import { Client, GatewayIntentBits, Collection, Partials, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, AttachmentBuilder } from 'discord.js';
import fs from 'fs';
import ms from 'ms';

// Leveling defaults (can be overridden via environment)
const XP_PER_MESSAGE = Number(process.env.XP_PER_MESSAGE) || 15;

// Simple JSON file helpers used by various systems
function loadAfk() {
    try {
        const raw = fs.readFileSync('./afk.json', 'utf8');
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
}

function checkCooldown(userData, command, durationMs, member) {
    // Admin role check: 1422695125355724890
    if (member && member.roles.cache.has('1422695125355724890')) {
        return { onCooldown: false };
    }

    const now = Date.now();
    if (!userData.cooldowns) userData.cooldowns = {};
    const lastUsed = userData.cooldowns[command] || 0;
    if (now - lastUsed < durationMs) {
        return { 
            onCooldown: true, 
            timeLeft: ms(durationMs - (now - lastUsed), { long: true }) 
        };
    }
    userData.cooldowns[command] = now;
    return { onCooldown: false };
}

function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

// small sleep helper used by minigames
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getXPForNextLevel(level) {
    if (level === Infinity) return Infinity;
    return level * 100;
}

function parseDuration(str) {
    const amount = parseInt(str);
    if (isNaN(amount)) return null;
    const unit = str.slice(-1).toLowerCase();
    if (unit === 'd') return amount * 24 * 60 * 60 * 1000;
    if (unit === 'h') return amount * 60 * 60 * 1000;
    if (unit === 'm') return amount * 60 * 1000;
    if (unit === 's') return amount * 1000;
    return amount * 60 * 1000; // Default minutes
}

function formatMarketItem(item, index) {
    const lockStatus = item.locked ? " 🔒" : "";
    return `[${index + 1}] ${item.title}${lockStatus} (x${item.quantity}) - ${formatAmount(item.price)}\n${item.description}\nSeller: ${item.seller}`;
}

// --- Clown roast helpers (used by $clown command) ---
const CLOWN_JOKES = [
    "You're like a cloud. When you disappear, it's a beautiful day.",
    "I'd explain it to you but I left my crayons at home.",
    "You're proof that evolution can go in reverse.",
    "If ignorance is bliss, you must be the happiest person alive.",
    "I'd agree with you but then we'd both be wrong.",
    "You're the reason the gene pool needs a lifeguard.",
    "Some drink from the fountain of knowledge; you only gargled.",
    "You bring everyone so much joy when you leave the room.",
    "I'd call you a tool, but even they serve a purpose.",
    "You're the human version of a participation trophy.",
    "If brains were dynamite, you couldn't blow your hat off.",
    "You're like a slinky — not really good for anything, but you bring a smile when pushed down the stairs.",
    "You're about as useful as the 'g' in lasagna.",
    "I'd give you a nasty look but you've already got one.",
    "Your secrets are always safe with me. I never even listen when you tell me them.",
    "You're not stupid; you just have bad luck thinking.",
    "I thought of you today. It reminded me to take out the trash.",
    "You're like the end pieces of bread in a loaf — everybody touches you but no one wants you.",
    "You have the right to remain silent because whatever you say will probably be foolish anyway.",
    "I'd call you a nobody but at least nobody tries.",
];

const clownRecent = [];
// Users who were recently clowned; their next message will trigger the bot reply
const clownedUsers = new Set();
// Recent images for smash-or-pass to avoid repeats
const sopRecentImages = [];

function pickClownJoke() {
    if (!Array.isArray(CLOWN_JOKES) || CLOWN_JOKES.length === 0) return "Here's a clown for you.";
    // try to avoid recent repeats
    for (let attempts = 0; attempts < 10; attempts++) {
        const idx = Math.floor(Math.random() * CLOWN_JOKES.length);
        const joke = CLOWN_JOKES[idx];
        if (!clownRecent.includes(joke)) {
            clownRecent.push(joke);
            if (clownRecent.length > 5) clownRecent.shift();
            return joke;
        }
    }
    return CLOWN_JOKES[Math.floor(Math.random() * CLOWN_JOKES.length)];
}

// Create Discord client
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions
    ],
    partials: [
        Partials.Message,
        Partials.Channel,
        Partials.Reaction
    ]
});

// track processed interactive prompts to avoid duplicate handling
const processedPrompts = new Set();

// Global error handlers to avoid process exit on unexpected errors
process.on('unhandledRejection', (reason, p) => {
    console.error('Unhandled Rejection at:', p, 'reason:', reason);
});
process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
});

// Store reaction roles: Map<messageId, Map<emoji, roleId>>
const reactionRoles = new Collection();

// Simple credits persistence helpers (economy.json)
function loadCredits() {
    try {
        const raw = fs.readFileSync('./economy.json', 'utf8');
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
}

function saveCredits(obj) {
    try {
        fs.writeFileSync('./economy.json', JSON.stringify(obj, null, 2), 'utf8');
    } catch (e) {
        console.error('Error saving economy.json', e);
    }
}

function getUserData(data, userId) {
    if (!data[userId]) {
        data[userId] = {
            credits: 0,
            level: 1,
            xp: 0,
            infLevels: false,
            infCredits: false,
            cooldowns: {},
            pocket: [],
            dailyStreak: 0,
            maxDailyStreak: 0,
            lastDailyClaim: 0,
            receivedMilestones: {}
        };
    }
    const u = data[userId];
    if (u.receivedMilestones === undefined) u.receivedMilestones = {};
    if (u.cooldowns === undefined) u.cooldowns = {};
    if (u.pocket === undefined) u.pocket = [];
    if (u.dailyStreak === undefined) u.dailyStreak = 0;
    if (u.maxDailyStreak === undefined) u.maxDailyStreak = 0;
    if (u.lastDailyClaim === undefined) u.lastDailyClaim = 0;
    if (u.credits === undefined) u.credits = 0;
    if (u.level === undefined) u.level = 1;
    if (u.xp === undefined) u.xp = 0;
    if (u.infLevels === undefined) u.infLevels = false;
    if (u.infCredits === undefined) u.infCredits = false;
    return u;
}

// Safely modify a user's credits in-memory without forcing a save; preserves non-negative credits
function addCreditPreserve(userData, amount) {
    if (!userData) return 0;
    if (userData.infCredits) return userData.credits || 0;
    const delta = typeof amount === 'number' ? amount : Number(amount) || 0;
    userData.credits = (userData.credits || 0) + delta;
    if (userData.credits < 0) userData.credits = 0;
    return userData.credits;
}
// Starboard config: channels to ignore and processed message cache
// Channels in this set are ignored (no star processing)
const STARBOARD_WHITELIST = new Set(['1442700628966113391', '1443401683198808144', '1422738645370146927']);
const starboardProcessed = new Set();
// Map original message ID -> forwarded message ID (in starboard channel)
const starboardMap = new Map();

// Admin role constant (used in several commands)
const ADMIN_ROLE_ID = '1422695125355724890';
// Minigame access role (member)
const MINIGAME_ACCESS_ROLE_ID = '1422694887140364391';
// Roles allowed to run force-moderation commands
const FORCE_COMMANDS_ROLE_IDS = ['1422695021752352860', '1442675108027174953'];
// No-XP role id (can be set via env). Default to server's No-XP role.
const NO_XP_ROLE_ID = process.env.NO_XP_ROLE_ID || '1447040383279435807';
// Role given to infinite-level users
const INF_LEVEL_ROLE_ID = process.env.INF_LEVEL_ROLE_ID || '1460801568470335560';
// Warns storage file
const WARNS_FILE = './warns.json';

// Formatting helpers for credits
function formatAmount(n) {
    if (n === Infinity) return '∞';
    if (n === -Infinity) return '-∞';
    if (typeof n !== 'number') n = Number(n) || 0;
    const abs = Math.abs(n);
    if (abs >= 1e18) return (n / 1e18).toFixed(2).replace(/\.00$/, '') + 'Qi';
    if (abs >= 1e15) return (n / 1e15).toFixed(2).replace(/\.00$/, '') + 'Qa';
    if (abs >= 1e12) return (n / 1e12).toFixed(2).replace(/\.00$/, '') + 'T';
    if (abs >= 1e9) return (n / 1e9).toFixed(2).replace(/\.00$/, '') + 'B';
    if (abs >= 1e6) return (n / 1e6).toFixed(2).replace(/\.00$/, '') + 'M';
    if (abs >= 1000) return (n / 1000).toFixed(2).replace(/\.00$/, '') + 'K';
    return n.toString();
}

function formatFullNumber(n) {
    if (n === Infinity) return '∞';
    if (n === -Infinity) return '-∞';
    if (typeof n !== 'number') n = Number(n) || 0;
    // preserve decimals if present
    if (Number.isInteger(n)) return n.toLocaleString('en-US');
    return n.toLocaleString('en-US');
}

// DM prompt helper: sends a DM with buttons for targets and resolves when user selects one.
async function promptUserForTarget(game, userId, title, targets, options = {}) {
    // targets: array of { id, label }
    try {
        const user = await client.users.fetch(userId);
        if (!user) return null;
        const chunks = [];
        for (let i = 0; i < targets.length; i += 5) chunks.push(targets.slice(i, i + 5));
        const dmMsg = await user.send({ content: title });

        // send buttons in the DM message (will create multiple messages if many chunks)
        const chunkPages = [];
        for (let i = 0; i < targets.length; i += 5) chunkPages.push(targets.slice(i, i + 5));

        const rows = chunkPages.map(chunk => {
            const row = new ActionRowBuilder();
            for (const t of chunk) {
                row.addComponents(new ButtonBuilder().setCustomId(`mafia_ep_${game.id}_${interaction.user.id}_${t.id}`).setLabel(t.label).setStyle(ButtonStyle.Primary));
            }
            return row;
        });

        await interaction.followUp({ content: title, components: rows, ephemeral: true });
        const msg = await interaction.fetchReply();

        return await new Promise((resolve) => {
            const collector = msg.createMessageComponentCollector({ componentType: ComponentType.Button, time: (options.timeout || 20000) });
            collector.on('collect', async i => {
                try {
                    if (i.user.id !== interaction.user.id) return i.reply({ content: 'This prompt is not for you.', ephemeral: true });
                    await i.deferUpdate();
                    const parts = i.customId.split('_');
                    const targetId = parts.slice(4).join('_');
                    collector.stop();
                    resolve(targetId);
                } catch (e) {
                    console.error('promptEphemeral collect error', e);
                }
            });
            collector.on('end', () => resolve(null));
        });
    } catch (e) {
        console.error('promptEphemeralForTarget error', e);
        return null;
    }
}

function parseAbbreviatedNumber(str) {
    if (str === undefined || str === null) return NaN;
    if (typeof str === 'number') return str;
    let s = String(str).trim().toLowerCase().replace(/,/g, '');
    if (s === 'infinity' || s === 'inf' || s === '∞') return Infinity;
    const match = s.match(/^(-?[0-9]*\.?[0-9]+)\s*([a-z]{0,2})$/i);
    if (!match) return NaN;
    let val = parseFloat(match[1]);
    const suffix = match[2];
    if (!suffix) return val;
    const map = { k: 1e3, m: 1e6, b: 1e9, t: 1e12, qa: 1e15, qi: 1e18, sx: 1e21 };
    const mult = map[suffix] || 1;
    return val * mult;
}

// Active minigame (only one riddle globally at a time)
let activeRiddle = null;
// Track recent riddles to avoid repeats (store IDs)
const recentRiddleIds = [];
const MAX_RECENT_RIDDLES = 50;

// Curated riddle pool with difficulty and genres (expandable)
const RIDDLE_POOL = [
    { id: 'r1', emojis: '🦁👑🌅', answer: 'the lion king', explanation: 'Lion + King + Sunrise (The Lion King).', hints: ['Think Disney', 'Main character is a lion'], difficulty: 'easy', genres: ['movie', 'kids', 'disney'] },
    { id: 'r2', emojis: '🕷️🧑‍🎓🏙️', answer: 'spider man', explanation: 'Spider + man + city (Spider-Man).', hints: ['He wears red and blue', 'Friendly neighborhood hero'], difficulty: 'easy', genres: ['movie', 'superhero', 'anime', 'manga'] },
    { id: 'r3', emojis: '🧊👸❄️', answer: 'frozen', explanation: 'Ice + princess + snow (Frozen).', hints: ['Let it go', 'Disney princess movie'], difficulty: 'easy', genres: ['movie', 'disney', 'kids'] },
    { id: 'r4', emojis: '👨‍🚀🌕🚀', answer: 'moon landing', explanation: 'Astronaut + moon + rocket (moon landing).', hints: ['1969 event', 'Neil Armstrong'], difficulty: 'medium', genres: ['history', 'space'] },
    { id: 'r5', emojis: '🧙‍♂️🧝‍♀️💍', answer: 'lord of the rings', explanation: 'Wizard + elf + ring (Lord of the Rings).', hints: ['Middle-earth', 'One ring to rule them all'], difficulty: 'medium', genres: ['book', 'movie', 'fantasy'] },
    { id: 'r6', emojis: '🍫🏭👦', answer: 'charlie and the chocolate factory', explanation: 'Chocolate + factory + boy (Charlie and the Chocolate Factory).', hints: ['Won a golden ticket', 'Willy Wonka'], difficulty: 'easy', genres: ['movie', 'kids'] },
    // Anime-specific examples
    { id: 'r7', emojis: '👦🔪🍜', answer: 'naruto ramen', explanation: 'Boy + knife + ramen (Naruto loves ramen).', hints: ['Ninja anime', 'Main character eats ramen'], difficulty: 'hard', genres: ['anime', 'manga'] },
    { id: 'r8', emojis: '👁️🔮🧭', answer: 'fullmetal alchemist', explanation: 'Eye + philosopher stone + compass (alchemical journey).', hints: ['Brothers on a quest', 'State alchemists'], difficulty: 'hard', genres: ['anime', 'manga', 'fantasy'] },
    { id: 'r9', emojis: '🕶️🔫👔', answer: 'cowboy bebop', explanation: 'Sunglasses + gun + suit (Cowboy Bebop).', hints: ['Space bounty hunters', 'Music jazz influences'], difficulty: 'medium', genres: ['anime', 'sci-fi'] }
];

function pickRiddle(difficultyArg, genreArg) {
    const diff = (difficultyArg || 'any').toLowerCase();
    const genre = (genreArg || 'any').toLowerCase();

    // Helper: check if riddle was recently used
    const recentlyUsed = (id) => recentRiddleIds.includes(id);

    // 1) Filter by both difficulty and genre when specified
    let pool = RIDDLE_POOL.filter(r => {
        if (recentlyUsed(r.id)) return false;
        if (diff !== 'any' && r.difficulty !== diff) return false;
        if (genre !== 'any' && !r.genres.map(g => g.toLowerCase()).includes(genre)) return false;
        return true;
    });

    // 2) If none, relax to difficulty only
    if (pool.length === 0 && diff !== 'any') {
        pool = RIDDLE_POOL.filter(r => !recentlyUsed(r.id) && r.difficulty === diff);
    }

    // 3) If still none, relax to genre only
    if (pool.length === 0 && genre !== 'any') {
        pool = RIDDLE_POOL.filter(r => !recentlyUsed(r.id) && r.genres.map(g => g.toLowerCase()).includes(genre));
    }

    // 4) Final fallback: any not-recent riddle
    if (pool.length === 0) {
        pool = RIDDLE_POOL.filter(r => !recentlyUsed(r.id));
    }

    // 5) If still empty (all riddles used recently), reset recent list and pick any
    if (pool.length === 0) {
        recentRiddleIds.length = 0;
        pool = RIDDLE_POOL.slice();
    }

    const chosen = pool[Math.floor(Math.random() * pool.length)];
    // mark chosen as used
    recentRiddleIds.push(chosen.id);
    if (recentRiddleIds.length > MAX_RECENT_RIDDLES) recentRiddleIds.shift();
    return chosen;
}

// Active number-guess games per-channel
const activeNumberGames = new Map();

// Mafia minigame storage
const MAFIA_FILE = './mafia_games.json';
function loadMafiaGamesFromFile() {
    try {
        const raw = JSON.parse(fs.readFileSync(MAFIA_FILE, 'utf8'));
        return raw || {};
    } catch (e) {
        return {};
    }
}
function saveMafiaGamesToFile(obj) {
    try {
        fs.writeFileSync(MAFIA_FILE, JSON.stringify(obj, null, 2), 'utf8');
    } catch (e) { console.error('Error saving mafia games:', e); }
}
// In-memory map of active lobbies: gameId -> gameData
const mafiaGames = new Map(Object.entries(loadMafiaGamesFromFile()));

// Role pools (from user's list)
const GOOD_ROLES = [
    'Bee','Bubble','Cactus','Centipede','Hornet','Jellyfish','Ladybug','Ocean Ladybug','Plastic','Queen Ant','Rock','Shell','Shiny Ladybug','Soldier Ant','Spider','Sponge','Starfish','Worker Ant'
];
const EVIL_ROLES = [
    'Dandelion','Dark Ladybug','Evil Centipede','Evil Desert Centipede','Fire Ant','Locust','Queen Fire Ant','Shiny Plastic','Tarantula','Urchin'
];
const INDEPENDENT_ROLES = ['Hexagon','Leech','Pentagon','Square'];

// Detailed role descriptions (copied from user's spec)
const ROLE_DESCRIPTIONS = {
    // Good
    'Bee': `Team: Good\n\nAbilities: Just your average mob. Vote the evil mobs out!`,
    'Bubble': `Team: Good\n\nAbilities: You will pop and die if anyone uses an ability on you during night, but reveal the person, role and the ability used!`,
    'Cactus': `Team: Good\n\nAbilities: You're prickly! Anyone who uses an ability on you during the night will die!`,
    'Centipede': `Team: Good\n\nAbilities: You're mistaken for evil by everyone!\nEvils see you as a random evil mob in the voting menu, while Spiders see you as evil.\nOnly Shiny Ladybug and Tarantula see you for who you truly are!`,
    'Hornet': `Team: Good\n\nAbilities: Don't go down without a fight! Use your missile to take someone down with you when you die!`,
    'Jellyfish': `Team: Good\n\nAbilities: Every night, choose to LINK someone to your electricity or ELECTROCUTE everyone linked!\nTry to electrocute the evil mobs!`,
    'Ladybug': `Team: Good\n\nAbilities: Use the power of roses to heal one player each night! You cannot choose the same player two nights in a row!`,
    'Ocean Ladybug': `Team: Good\n\nAbilities: Each night, use your powers to see how many evil mobs remain!`,
    'Plastic': `Team: Good\n\nAbilities: Investigate a player every night! You will be told the first vowel of their role!`,
    'Queen Ant': `Team: Good\n\nAbilities: As the monarch, your votes count for 3 during meetings!`,
    'Rock': `Team: Good\n\nAbilities: Your strength and stability gives you two lives!\nWatch out — this doesn't protect you from execution in a meeting!`,
    'Shell': `Team: Good\n\nAbilities: At night, use your one-time ability to redirect all attacks on others to you, sacrificing yourself!`,
    'Shiny Ladybug': `Team: Good\n\nAbilities: Powered by Yggdrasil, discover the role of a dead player each night!`,
    'Soldier Ant': `Team: Good\n\nAbilities: Use your one-time use ability during Night to kill a player! If they are friendly, you will die of guilt.`,
    'Spider': `Team: Good\n\nAbilities: Use your third eye to discover whether a player is good or evil each night!`,
    'Sponge': `Team: Good\n\nAbilities: During any pre-night, use your one-time ability to connect two players! If one dies, the other dies with them!`,
    'Starfish': `Team: Good\n\nAbilities: When you die, use your ability to give your remains to a player, granting them an extra life!`,
    'Worker Ant': `Team: Good\n\nAbilities: Use your night ability to see the identities of other Worker Ants!`,

    // Evil
    'Dark Ladybug': `Team: Evil\n\nAbilities: At night, use your mystical powers to heal a player!\nAlso, vote with your fellow evil mobs to kill someone every night!`,
    'Dandelion': `Team: Evil\n\nAbilities: During the pre-night phase, choose a victim to shoot your dandelion at! Any night abilities of your victim will be negated.\nYou cannot choose the same person two nights in a row.\nAlso, vote with your fellow evil mobs to kill someone every night!`,
    'Evil Centipede': `Team: Evil\n\nAbilities: Vote with your fellow evil mobs to kill someone every night! Don't get caught!`,
    'Evil Desert Centipede': `Team: Evil\n\nAbilities: Vote with your fellow evil mobs to kill someone every night!\nYou're too fast, so any pesky Spiders will be unable to tell that you're evil!`,
    'Fire Ant': `Team: Evil\n\nAbilities: At night, use your one-time ability to kill someone! Be warned, you can't tell who your fellow evils are.\nAfter you use your ability, vote with your fellow evil mobs to kill someone every night!`,
    'Locust': `Team: Evil\n\nAbilities: At pre-night, send a message to all evils!\nAlso, vote with your fellow evil mobs to kill someone every night!`,
    'Queen Fire Ant': `Team: Evil\n\nAbilities: Vote with your fellow evil mobs to kill someone every night!\nWhen you die, take someone down with you by shooting your fire missile!`,
    'Shiny Plastic': `Team: Evil\n\nAbilities: At night, see if a specific role is still alive!\nAlso, vote with your fellow evil mobs to kill someone every night!`,
    'Tarantula': `Team: Evil\n\nAbilities: At night, investigate a player to see their role!\nAlso, vote with your fellow evil mobs to kill someone every night!`,
    'Urchin': `Team: Evil\n\nAbilities: During the pre-night phase, choose a victim to mute until the next meeting's voting ends! You cannot choose the same person two nights in a row.\nAlso, vote with your fellow evil mobs to kill someone every night!`,

    // Independent
    'Leech': `Team: Independent\n\nAbilities: Protect your host at all costs! You win if your host survives till the end, regardless of if you die or not!\nYou can heal your host each night, but not twice in a row!\nIf you are successful, you will get half of the credits`,
    'Pentagon': `Team: Independent\n\nAbilities: You have 5 lives! Use your one-time ability to kill as many people as possible by guessing their roles! You can also investigate the role of one person every night. You win if you're the last one standing!`,
    'Square': `Team: Independent\n\nAbilities: You win if you get executed by being voted out in a meeting! (Flowr, after all is not your game! Return to diep!)`,
    'Hexagon': `Team: Independent\n\nAbilities: You win if you get voted out, stealing half the reward and multiplying the rest by 6.66x. (Special independent win effect.)`
};

function pickRolesForPlayers(playerIds) {
    const n = playerIds.length;
    const numEvil = Math.max(1, Math.floor(n / 3));
    const includeIndependent = n >= 6 ? (Math.random() < 0.25) : false;

    // clone arrays
    const goods = GOOD_ROLES.slice();
    const evils = EVIL_ROLES.slice();
    const inds = INDEPENDENT_ROLES.slice();

    // shuffle helper
    const shuffle = (arr) => arr.sort(() => Math.random() - 0.5);
    shuffle(playerIds);

    const roles = {};
    // assign evils
    shuffle(evils);
    for (let i = 0; i < numEvil && i < playerIds.length; i++) {
        roles[playerIds[i]] = { role: evils[i % evils.length], team: 'Evil' };
    }

    // independent
    let idx = numEvil;
    if (includeIndependent && idx < playerIds.length) {
        shuffle(inds);
        roles[playerIds[idx]] = { role: inds[0], team: 'Independent' };
        idx++;
    }

    // remaining are good
    shuffle(goods);
    let gix = 0;
    for (let i = idx; i < playerIds.length; i++) {
        roles[playerIds[i]] = { role: goods[gix % goods.length], team: 'Good' };
        gix++;
    }

    return roles; // map userId -> {role, team}
}

function countAliveByTeam(game) {
    const alive = { Good: 0, Evil: 0, Independent: 0 };
    for (const pid of game.players) {
        if (!game.alive || game.alive[pid] === false) continue;
        const r = game.roles[pid];
        if (!r) continue;
        alive[r.team] = (alive[r.team] || 0) + 1;
    }
    return alive;
}

async function runGameLoop(game) {
    const ch = await client.channels.fetch(game.channelId).catch(() => null);
    if (!ch) return console.error('Game channel not found for', game.id);

    game.phase = 'night';
    game.round = game.round || 0;
    game.alive = game.alive || {};
    for (const p of game.players) game.alive[p] = true;
    game.roles = game.roles || {};
    // track server-applied timeouts for dead players so we can clear them at game end
    game.serverMuted = game.serverMuted || {};
    saveMafiaGamesToFile(Object.fromEntries(mafiaGames));

    const chunk = (arr, size) => {
        const out = [];
        for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
        return out;
    };

    const checkWin = () => {
        const aliveCounts = countAliveByTeam(game);
        const good = aliveCounts.Good || 0;
        const evil = aliveCounts.Evil || 0;
        if (evil === 0 && good > 0) return 'Good';
        if (evil >= good && evil > 0) return 'Evil';
        return null;
    };

    while (true) {
        game.round++;
        // Night phase: resolve pre-night, abilities, redirects, protections and kills
        game.phase = 'night';
        await ch.send({ embeds: [new EmbedBuilder().setTitle(`🌙 Night #${game.round}`).setDescription('The mob drifts to sleep...').setColor(0x222244)] });

        // Initialize temporary action trackers
        game.preNight = game.preNight || {};
        game.protections = {}; // map userId -> protection count
        game.redirectTo = {}; // map targetId -> redirectTargetId
        game.links = game.links || []; // for jellyfish/sponge links: array of [a,b]
        game.muted = game.muted || {}; // muted during next meeting
        game.oneTimeUsed = game.oneTimeUsed || {}; // track one-time abilities used
        game.nightActions = []; // pending actions {actor, role, type, target}

        // PRE-NIGHT PHASE: Dandelion, Locust, Sponge, Urchin
        const alive = game.players.filter(p => game.alive[p]);
        // announce pre-night and provide a 'Use Pre-night' button
        const preRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`mafia_prenight_use_${game.id}`).setLabel('Use Pre-night Ability').setStyle(ButtonStyle.Primary)
        );
        const preMsg = await ch.send({ embeds: [new EmbedBuilder().setTitle('Pre-night Phase').setDescription('Players with pre-night abilities (Dandelion, Locust, Sponge, Urchin) click the button to perform your action. You will receive a private prompt to pick targets.').setColor(0x5865F2)], components: [preRow] });
        const preCollector = preMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 20000 });

        preCollector.on('collect', async inter => {
            try {
                await inter.deferReply({ ephemeral: true });
                const uid = inter.user.id;
                const info = game.roles[uid];
                if (!info) return inter.followUp({ content: 'You have no role in this game.', ephemeral: true });
                const role = info.role;
                if (!['Dandelion','Locust','Sponge','Urchin'].includes(role)) return inter.followUp({ content: 'Your role has no pre-night ability.', ephemeral: true });

                // prepare target list
                const targets = alive.filter(x => x !== uid).map(t=>({ id: t, label: (client.users.cache.get(t)?.username || t).slice(0, 25) }));
                if (role === 'Dandelion') {
                    const sel = await promptEphemeralForTarget(inter, game, 'Dandelion — choose a pre-night target to negate their night ability:', targets);
                    if (sel) { game.preNight[uid] = { action: 'dandelion', target: sel }; game.negated = game.negated || {}; game.negated[sel]=true; await inter.followUp({ content: `Dandelion targeted <@${sel}>`, ephemeral: true }); }
                } else if (role === 'Locust') {
                    // Locust: just send a DM message to evils — we'll record a note
                    const evils = game.players.filter(x=>game.roles[x] && game.roles[x].team==='Evil');
                    await inter.followUp({ content: `Locust will notify evils via channel message.`, ephemeral: true });
                    await ch.send({ embeds: [new EmbedBuilder().setTitle('(Pre-night) Locust').setDescription(`Locust (<@${uid}>) whispers to evils: ${evils.map(e=>`<@${e}>`).join(' ')}`).setColor(0x993333)] });
                } else if (role === 'Sponge') {
                    if (game.oneTimeUsed[uid]) return inter.followUp({ content: 'You have already used your Sponge ability.', ephemeral: true });
                    const a = await promptEphemeralForTarget(inter, game, 'Sponge — choose first player to link:', targets);
                    if (!a) return inter.followUp({ content: 'No selection.', ephemeral: true });
                    const targets2 = targets.filter(t=>t.id !== a);
                    const b = await promptEphemeralForTarget(inter, game, 'Sponge — choose second player to link:', targets2);
                    if (b) { game.links.push([a,b]); game.oneTimeUsed[uid]=true; await inter.followUp({ content: `Sponge linked <@${a}> and <@${b}>.`, ephemeral: true }); await ch.send({ embeds: [new EmbedBuilder().setTitle('(Pre-night) Sponge').setDescription(`<@${a}> and <@${b}> have been linked. If one dies, the other dies with them.`).setColor(0x22AA88)] }); }
                } else if (role === 'Urchin') {
                    const sel = await promptEphemeralForTarget(inter, game, 'Urchin — choose a player to mute next meeting:', targets);
                    if (sel) { game.muted[sel]=true; await inter.followUp({ content: `Urchin muted <@${sel}> for next meeting.`, ephemeral: true }); await ch.send({ embeds: [new EmbedBuilder().setTitle('(Pre-night) Urchin').setDescription(`<@${sel}> has been muted for the next meeting.`).setColor(0x444488)] }); }
                }
            } catch (e) { console.error('pre-night collect error', e); }
        });

        await new Promise(res => preCollector.on('end', res));

        // NIGHT ACTION COLLECTION (interactive)
        // Announce night abilities and provide a 'Use Night Ability' button for players with night actions
        const nightRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`mafia_night_use_${game.id}`).setLabel('Use Night Ability').setStyle(ButtonStyle.Primary)
        );
        const nightAnn = await ch.send({ embeds: [new EmbedBuilder().setTitle('Night Phase').setDescription('Players with night abilities click the button to perform your action. You will receive a private prompt to pick targets.').setColor(0x222244)], components: [nightRow] });
        const nightCollector = nightAnn.createMessageComponentCollector({ componentType: ComponentType.Button, time: 25000 });

        // helper to build target choices for DM
        const buildTargets = (excl=[]) => alive.filter(x=>!excl.includes(x)).map(t=>({ id: t, label: (client.users.cache.get(t)?.username || t).slice(0, 25) }));

        nightCollector.on('collect', async inter => {
            try {
                await inter.deferReply({ ephemeral: true });
                const uid = inter.user.id;
                const info = game.roles[uid];
                if (!info) return inter.followUp({ content: 'You have no role in this game.', ephemeral: true });
                const role = info.role;
                if (game.negated && game.negated[uid]) return inter.followUp({ content: 'Your night ability was negated.', ephemeral: true });

                // list of roles that have night abilities
                const nightRoles = ['Soldier Ant','Fire Ant','Dark Ladybug','Ladybug','Leech','Shell','Jellyfish','Spider','Plastic','Tarantula','Shiny Ladybug','Shiny Plastic','Worker Ant'];
                if (!nightRoles.includes(role)) return inter.followUp({ content: 'Your role has no night ability.', ephemeral: true });

                const targets = buildTargets([uid]);
                if (role === 'Soldier Ant' || role === 'Fire Ant') {
                    if (game.oneTimeUsed[uid]) return inter.followUp({ content: 'You already used your one-time kill.', ephemeral: true });
                    const sel = await promptEphemeralForTarget(inter, game, `${role} — choose a target to kill:`, targets);
                    if (sel) { game.nightActions.push({ actor: uid, role, type: 'kill', target: sel, sourceRole: role }); game.oneTimeUsed[uid]=true; await inter.followUp({ content: `Target recorded: <@${sel}>`, ephemeral: true }); }
                } else if (role === 'Dark Ladybug' || role === 'Ladybug') {
                    const sel = await promptEphemeralForTarget(inter, game, `${role} — choose a player to heal/protect:`, targets);
                    if (sel) { game.protections[sel]=(game.protections[sel]||0)+1; await inter.followUp({ content: `Protected <@${sel}> for this night.`, ephemeral: true }); }
                } else if (role === 'Leech') {
                    // choose a host to latch onto
                    const sel = await promptEphemeralForTarget(inter, game, `Leech — choose a host to latch onto (you win with them):`, targets);
                    if (sel) { game.leechHost = sel; await inter.followUp({ content: `You latched onto <@${sel}>`, ephemeral: true }); }
                } else if (role === 'Shell') {
                    // Shell: choose whether to standby (auto-activate if needed) or use now to redirect
                    if (game.oneTimeUsed[uid]) return inter.followUp({ content: 'Shell already used.', ephemeral: true });
                    game.shells = game.shells || []; game.shells.push(uid); game.oneTimeUsed[uid]=false;
                    await inter.followUp({ content: 'Shell is on standby and will redirect attacks if necessary.', ephemeral: true });
                } else if (role === 'Jellyfish') {
                    // present choice: Link someone or Electrocute linked
                    const choiceRow = new ActionRowBuilder().addComponents(
                        new ButtonBuilder().setCustomId(`mafia_jelly_${game.id}_${uid}_LINK`).setLabel('Link Someone').setStyle(ButtonStyle.Primary),
                        new ButtonBuilder().setCustomId(`mafia_jelly_${game.id}_${uid}_ELECTROCUTE`).setLabel('Electrocute Linked').setStyle(ButtonStyle.Danger),
                        new ButtonBuilder().setCustomId(`mafia_jelly_${game.id}_${uid}_CANCEL`).setLabel('Cancel').setStyle(ButtonStyle.Secondary)
                    );
                    await inter.followUp({ content: 'Jellyfish — choose to link someone or electrocute your linked targets:', components: [choiceRow], ephemeral: true });
                    const choiceMsg = await inter.fetchReply();
                    const choiceCollector = choiceMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 15000 });
                    const choice = await new Promise((resolve) => {
                        choiceCollector.on('collect', async i => {
                            if (i.user.id !== uid) { await i.reply({ content: 'Not for you.', ephemeral: true }); return; }
                            await i.deferUpdate();
                            const parts = i.customId.split('_');
                            const action = parts[parts.length-1];
                            choiceCollector.stop();
                            resolve(action);
                        });
                        choiceCollector.on('end', () => resolve(null));
                    });
                    if (!choice) { await inter.followUp({ content: 'No jellyfish action chosen.', ephemeral: true }); }
                    else if (choice === 'LINK') {
                        const sel = await promptEphemeralForTarget(inter, game, `Jellyfish — choose a player to link:`, targets);
                        if (sel) { game.jellyData = game.jellyData || { links: [], linkedBy: {} }; game.jellyData.links.push([uid, sel]); game.jellyData.linkedBy[uid]=game.jellyData.linkedBy[uid]||[]; game.jellyData.linkedBy[uid].push(sel); await inter.followUp({ content: `Linked to <@${sel}>`, ephemeral: true }); }
                    } else if (choice === 'ELECTROCUTE') {
                        game.jellyData = game.jellyData || { links: [], linkedBy: {} };
                        const linked = (game.jellyData.linkedBy && game.jellyData.linkedBy[uid]) || [];
                        if (linked.length === 0) { await inter.followUp({ content: 'You have no linked targets to electrocute.', ephemeral: true }); }
                        else {
                            for (const t of linked) game.nightActions.push({ actor: uid, role: 'Jellyfish', type: 'electrocute', target: t });
                            // clear links for this jelly
                            delete game.jellyData.linkedBy[uid];
                            game.jellyData.links = (game.jellyData.links||[]).filter(l => l[0] !== uid);
                            await inter.followUp({ content: `Electrocuted ${linked.map(x=>`<@${x}>`).join(', ')}`, ephemeral: true });
                        }
                    } else {
                        await inter.followUp({ content: 'Cancelled.', ephemeral: true });
                    }
                } else if (role === 'Spider') {
                    const sel = await promptEphemeralForTarget(inter, game, `Spider — choose a player to investigate (reveals team):`, targets);
                    if (sel) { const info2 = game.roles[sel]; const alignment = info2 ? info2.team : 'Unknown'; await inter.followUp({ content: `Spider result: <@${sel}> is ${alignment}`, ephemeral: true }); }
                } else if (role === 'Plastic') {
                    const sel = await promptEphemeralForTarget(inter, game, `Plastic — choose a player to investigate (first vowel of role):`, targets);
                    if (sel) { const r = game.roles[sel]?game.roles[sel].role:''; const firstVowel = (r.match(/[aeiou]/i)||[''])[0]||''; await inter.followUp({ content: `Plastic investigation: first vowel of <@${sel}>'s role is '${firstVowel}'`, ephemeral: true }); }
                } else if (role === 'Tarantula') {
                    const sel = await promptEphemeralForTarget(inter, game, `Tarantula — choose a player to investigate (reveals exact role):`, targets);
                    if (sel) { const r = game.roles[sel]?game.roles[sel].role:'Unknown'; await inter.followUp({ content: `Tarantula result: <@${sel}> is ${r}`, ephemeral: true }); }
                } else if (role === 'Shiny Ladybug') {
                    // choose a dead player to reveal
                    const dead = game.players.filter(p=>!game.alive[p]);
                    const dt = dead.map(t=>({ id: t, label: (client.users.cache.get(t)?.username||t).slice(0,25) }));
                    if (dt.length===0) return inter.followUp({ content: 'No dead players to check.', ephemeral: true });
                    const sel = await promptEphemeralForTarget(inter, game, `Shiny Ladybug — choose a dead player to check:`, dt);
                    if (sel) { const r = game.roles[sel]?game.roles[sel].role:'Unknown'; await inter.followUp({ content: `Shiny Ladybug checked dead player <@${sel}>: ${r}`, ephemeral: true }); }
                } else if (role === 'Shiny Plastic') {
                    // check if role exists alive
                    const sel = await promptEphemeralForTarget(inter, game, `Shiny Plastic — choose a role-name to check if alive (choose a player who has that role):`, targets);
                    if (sel) { const r = game.roles[sel]?game.roles[sel].role:''; const exists = game.players.some(p=>game.roles[p] && game.roles[p].role === r); await inter.followUp({ content: `Shiny Plastic result: role ${r} alive? ${exists}`, ephemeral: true }); }
                } else if (role === 'Worker Ant') {
                    // reveal other worker ants
                    const others = game.players.filter(p=>game.roles[p] && game.roles[p].role==='Worker Ant' && p!==uid);
                    await inter.followUp({ content: `Other Worker Ants: ${others.map(x=>`<@${x}>`).join(', ')||'None'}`, ephemeral: true });
                }
            } catch (e) { console.error('night collect error', e); }
        });

        await new Promise(res => nightCollector.on('end', res));

        // after interactive collection, allow alive evils to cast a collective night vote
        const evilPlayers = game.players.filter(p => game.roles[p] && game.roles[p].team === 'Evil' && game.alive[p]);
        game.nightVotes = game.nightVotes || {};
        if (evilPlayers.length > 0) {
            const voteRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`mafia_evil_vote_${game.id}`).setLabel('Evil Vote').setStyle(ButtonStyle.Danger)
            );
            const voteEmbed = new EmbedBuilder()
                .setTitle('EVIL MOBS')
                .setDescription("If you are evil, click the button below to vote on a victim!")
                .setColor(0x990000);

            const voteMsg = await ch.send({ embeds: [voteEmbed], components: [voteRow] });
            const voteCollector = voteMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 20000 });

            voteCollector.on('collect', async vi => {
                try {
                    if (vi.user.bot) return vi.reply({ content: 'Bots cannot vote.', ephemeral: true });
                    if (!evilPlayers.includes(vi.user.id)) return vi.reply({ content: 'You are not an alive evil player for this game.', ephemeral: true });

                    // build possible targets: exclude evils and the voter themself
                    const possible = alive.filter(p => !evilPlayers.includes(p) && p !== vi.user.id);
                    const targets = possible.map(t => ({ id: t, label: (client.users.cache.get(t)?.username || t).slice(0, 25) }));
                    if (targets.length === 0) return vi.reply({ content: 'No valid targets available to vote for.', ephemeral: true });

                    // Build ephemeral buttons for this voter (avoid nested defer/followUp complexity)
                    const chunks = [];
                    for (let i = 0; i < targets.length; i += 5) chunks.push(targets.slice(i, i + 5));
                    const rows = chunks.map(chunk => {
                        const row = new ActionRowBuilder();
                        for (const t of chunk) row.addComponents(new ButtonBuilder().setCustomId(`mafia_ev_${game.id}_${vi.user.id}_${t.id}`).setLabel(t.label).setStyle(ButtonStyle.Primary));
                        return row;
                    });

                    await vi.reply({ content: 'Evil — choose a victim (this is private):', components: rows, ephemeral: true });
                    const replyMsg = await vi.fetchReply();

                    const sel = await new Promise((resolve) => {
                        const coll = replyMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 20000 });
                        coll.on('collect', async ii => {
                            try {
                                if (ii.user.id !== vi.user.id) return ii.reply({ content: 'This prompt is not for you.', ephemeral: true });
                                await ii.deferUpdate();
                                const parts = ii.customId.split('_');
                                const targetId = parts.slice(4).join('_');
                                coll.stop();
                                resolve(targetId);
                            } catch (err) { console.error('evil ephemeral collect error', err); }
                        });
                        coll.on('end', () => resolve(null));
                    });

                    if (sel) {
                        game.nightVotes[vi.user.id] = sel;
                        try { await vi.followUp({ content: `Your vote has been recorded for <@${sel}>.`, ephemeral: true }); } catch (e) {}
                    } else {
                        try { await vi.followUp({ content: 'No selection made.', ephemeral: true }); } catch (e) {}
                    }
                } catch (e) { console.error('evil vote collect error', e); }
            });

            await new Promise(res => voteCollector.on('end', res));
            try { await voteMsg.edit({ components: [] }); } catch (e) { }
        }

        // After voting window, if no valid votes, fallback to random non-evil target
        const validVotes = Object.values(game.nightVotes || {}).filter(v => v && !evilPlayers.includes(v));
        if (!validVotes || validVotes.length === 0) {
            const possible = alive.filter(p => !evilPlayers.includes(p));
            const fallback = possible.length ? possible[Math.floor(Math.random() * possible.length)] : null;
            if (fallback) game.nightActions.push({ actor: 'EvilVote', role: 'Evil', type: 'kill', target: fallback });
        } else {
            // Tally votes and pick the highest-voted valid target
            const tall = {};
            for (const v of validVotes) tall[v] = (tall[v] || 0) + 1;
            let m = 0; let evilTarget = null;
            for (const [t, c] of Object.entries(tall)) if (c > m) { m = c; evilTarget = t; }
            if (evilTarget) game.nightActions.push({ actor: 'EvilVote', role: 'Evil', type: 'kill', target: evilTarget });
        }

        // REDIRECTS: Shell can sacrifice to redirect all kills to them. If any pending kills exist and shells available, pick first shell to absorb.
        // Snapshot all night actions now so they execute regardless of later death changes
        const allNightActions = (game.nightActions || []).slice();
        // First, build preliminary kills from one-time actions and evils
        const pendingKills = allNightActions.filter(a => a.type === 'kill').slice();

            if (pendingKills.length > 0 && game.shells && game.shells.length>0) {
            const shellId = game.shells[0];
            // redirect all kills targeting others to shell
            for (const k of pendingKills) {
                if (k.target !== shellId) k.target = shellId;
            }
            // mark shell as used
            game.oneTimeUsed[shellId] = true;
            await ch.send({ embeds: [new EmbedBuilder().setDescription(`A Shell (<@${shellId}>) sacrificed themself to redirect attacks!`).setColor(0xAAAAAA)] });
        }

        // Apply protections and resolve kills in order: one-time kills first (Soldier/Fire), then evil vote kill, then electrocutions
        // snapshot who's alive before resolving night actions so we can detect newly-dead players
        const aliveBeforeIds = Object.keys(game.alive || {}).filter(id => game.alive[id]);
        // Gather list of resolved deaths to apply reactive abilities
        const deathsThisNight = [];

        // helper to attempt kill
        const attemptKill = (k) => {
            const tgt = k.target;
            if (!game.alive[tgt]) return false;
            // protections
            const prot = game.protections[tgt] || 0;
            if (prot > 0) { game.protections[tgt] = prot - 1; return false; }
            // rock extra life
            if (game.rockLives && game.rockLives[tgt] > 1) { game.rockLives[tgt] -= 1; return false; }
            // bubble: pops on any ability and reveals attacker
            if (game.roles[tgt] && game.roles[tgt].role === 'Bubble') {
                // bubble dies and reveals the actor
                deathsThisNight.push({ victim: tgt, cause: k, reveal: true });
                return true;
            }
            // normal death
            deathsThisNight.push({ victim: tgt, cause: k });
            return true;
        };

        // resolve one-time kills (use snapshot so actor death doesn't cancel their action)
        for (const action of allNightActions.filter(a => a.type === 'kill' && a.sourceRole && (a.sourceRole === 'Soldier Ant' || a.sourceRole === 'Fire Ant'))) {
            attemptKill(action);
        }

        // resolve evil group kill (we added as EvilVote)
        for (const action of allNightActions.filter(a => a.actor === 'EvilVote' && a.type === 'kill')) {
            attemptKill(action);
        }

        // resolve electrocutions
        for (const action of allNightActions.filter(a => a.type === 'electrocute')) {
            attemptKill(action);
        }

        // apply deaths
        for (const d of deathsThisNight) {
            const v = d.victim;
            if (!game.alive[v]) continue;
            game.alive[v] = false;
            await ch.send({ embeds: [new EmbedBuilder().setDescription(`☠️ <@${v}> was killed during the night.`).setColor(0x551111)] });
            // bubble reveal
            if (d.reveal && d.cause && d.cause.actor) {
                const actor = d.cause.actor;
                const roleA = (game.roles[actor] && game.roles[actor].role) || 'Unknown';
                await ch.send({ embeds: [new EmbedBuilder().setDescription(`🔎 Bubble popped! Revealed attacker: <@${actor}> — Role: ${roleA} — Ability used: ${d.cause.sourceRole||d.cause.type}`).setColor(0xFFAA00)] });
            }
            // Cactus retaliation: if victim was cactus, the first attacker dies (we'll kill the actor if present)
            if (game.roles[v] && game.roles[v].role === 'Cactus') {
                const attacker = d.cause && d.cause.actor;
                    if (attacker && game.alive[attacker]) {
                    game.alive[attacker] = false;
                    await ch.send({ embeds: [new EmbedBuilder().setDescription(`🌵 Cactus retaliation! <@${attacker}> died after attacking a Cactus.`).setColor(0x228822)] });
                }
            }
            // Hornet revenge on death
            if (game.roles[v] && game.roles[v].role === 'Hornet') {
                const target = randTarget([v]);
                if (target) { game.alive[target] = false; await ch.send({ embeds: [new EmbedBuilder().setDescription(`💥 Hornet revenge: <@${v}> took down <@${target}> with them!`).setColor(0xFF7700)] }); }
            }
            // Starfish: grant extra life to random player
            if (game.roles[v] && game.roles[v].role === 'Starfish') {
                const rec = randTarget([]);
                if (rec) { game.rockLives = game.rockLives || {}; game.rockLives[rec] = (game.rockLives[rec] || 1) + 1; await ch.send({ embeds: [new EmbedBuilder().setDescription(`⭐ Starfish gave an extra life to <@${rec}>!`).setColor(0x66CCFF)] }); }
            }
            // Queen Fire Ant revenge (on death)
            if (game.roles[v] && game.roles[v].role === 'Queen Fire Ant') {
                const target = randTarget([v]); if (target) { game.alive[target]=false; await ch.send({ embeds: [new EmbedBuilder().setDescription(`🔥 Queen Fire Ant revenge kills <@${target}>!`).setColor(0xDD3311)] }); }
            }
            // Sponge link deaths: if someone linked dies, kill linked partner
            for (const link of game.links || []) {
                if (link[0] === v && game.alive[link[1]]) { game.alive[link[1]] = false; await ch.send({ embeds: [new EmbedBuilder().setDescription(`🧽 Linked death: <@${link[1]}> dies with <@${v}>.`).setColor(0xCCCCCC)] }); }
                if (link[1] === v && game.alive[link[0]]) { game.alive[link[0]] = false; await ch.send({ embeds: [new EmbedBuilder().setDescription(`🧽 Linked death: <@${link[0]}> dies with <@${v}>.`).setColor(0xCCCCCC)] }); }
            }
        }

        // after applying deaths, server-mute newly dead players (if bot has permission)
        try {
            const newlyDead = (aliveBeforeIds || []).filter(id => !game.alive[id]);
            if (newlyDead.length > 0 && ch && ch.guild) {
                const muteDur = 28 * 24 * 60 * 60 * 1000; // 28 days (Discord max timeout)
                for (const uid of newlyDead) {
                    try {
                        const member = await ch.guild.members.fetch(uid).catch(() => null);
                        if (!member) continue;
                        await member.timeout(muteDur, `Mafia: player died`).catch(() => null);
                        game.serverMuted = game.serverMuted || {};
                        game.serverMuted[uid] = true;
                    } catch (e) { console.error('Error applying server timeout to dead player', e); }
                }
                if (Object.keys(game.serverMuted || {}).length > 0) {
                    mafiaGames.set(game.id, game);
                    saveMafiaGamesToFile(Object.fromEntries(mafiaGames));
                }
            }
        } catch (e) { console.error('Error muting newly dead players:', e); }

        // cleanup nightly transient state
        game.nightVotes = {};
        game.negated = {};

        // Special case: if only 1 Good and 1 Evil remain, resolve by Rock/Paper/Scissors
        const aliveCountsNow = countAliveByTeam(game);
        if ((aliveCountsNow.Good === 1) && (aliveCountsNow.Evil === 1)) {
            // find the player ids
            let goodId = null, evilId = null;
            for (const pid of game.players) {
                if (!game.alive[pid]) continue;
                const r = game.roles[pid];
                if (!r) continue;
                if (r.team === 'Good') goodId = pid;
                if (r.team === 'Evil') evilId = pid;
            }
            if (goodId && evilId) {
                const tieEmbed = new EmbedBuilder()
                    .setTitle('TIE BREAKER — Rock Paper Scissors')
                    .setDescription(`TIE <@${goodId}> and <@${evilId}> — choose Rock, Paper or Scissors!`) .setColor(0xFFAA00);
                const rpsRow = new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId(`mafia_rps_${game.id}_rock`).setLabel('Rock').setStyle(ButtonStyle.Primary),
                    new ButtonBuilder().setCustomId(`mafia_rps_${game.id}_paper`).setLabel('Paper').setStyle(ButtonStyle.Success),
                    new ButtonBuilder().setCustomId(`mafia_rps_${game.id}_scissors`).setLabel('Scissors').setStyle(ButtonStyle.Danger)
                );

                const rpsMsg = await ch.send({ embeds: [tieEmbed], components: [rpsRow] });
                const rpsChoices = {};
                const rpsCollector = rpsMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 30000 });
                rpsCollector.on('collect', async ii => {
                    try {
                        if (ii.user.bot) return ii.reply({ content: 'Bots cannot play.', ephemeral: true });
                        if (ii.user.id !== goodId && ii.user.id !== evilId) return ii.reply({ content: 'You are not part of this tie-breaker.', ephemeral: true });
                        await ii.deferReply({ ephemeral: true });
                        const choice = ii.customId.split('_').slice(-1)[0];
                        rpsChoices[ii.user.id] = choice;
                        await ii.followUp({ content: `You chose **${choice}**`, ephemeral: true });
                        // if both have chosen, stop
                        if (rpsChoices[goodId] && rpsChoices[evilId]) rpsCollector.stop('both');
                    } catch (e) { console.error('rps collect error', e); }
                });

                await new Promise(res => rpsCollector.on('end', res));
                try { await rpsMsg.edit({ components: [] }); } catch (e) {}

                const a = rpsChoices[goodId];
                const b = rpsChoices[evilId];
                if (!a || !b) {
                    await ch.send({ embeds: [new EmbedBuilder().setDescription('Tie-breaker timed out. No changes.').setColor(0x888888)] });
                } else if (a === b) {
                    await ch.send({ embeds: [new EmbedBuilder().setDescription(`Both chose **${a}** — it's a tie. No one dies.`).setColor(0x888888)] });
                } else {
                    const wins = { rock: 'scissors', scissors: 'paper', paper: 'rock' };
                    let winnerId = null, loserId = null;
                    if (wins[a] === b) { winnerId = goodId; loserId = evilId; }
                    else { winnerId = evilId; loserId = goodId; }
                    game.alive[loserId] = false;
                    await ch.send({ embeds: [new EmbedBuilder().setDescription(`<@${winnerId}> wins the tie-breaker! <@${loserId}> has been eliminated.`).setColor(0xFF8800)] });
                }
            }
        }

        // Check win
        let winner = checkWin();
        if (winner) {
            // Build victory header
            const friendly = winner === 'Good';
            const title = friendly ? 'Friendly Victory!' : 'Evil Victory!';
            const desc = friendly ? 'The good mobs have voted out the evil mobs and won!' : 'The evil mobs have eliminated the good mobs and won!';
            const header = new EmbedBuilder().setTitle(title).setDescription(desc).setColor(friendly ? 0x00AA00 : 0xAA0000);
            await ch.send({ embeds: [header] });

            // ROLES list
            const roleLines = [];
            for (const pid of game.players) {
                const info = game.roles && game.roles[pid] ? game.roles[pid] : { role: 'Unknown', team: 'Unknown' };
                roleLines.push(`<@${pid}>: ${info.role} (${info.team})`);
            }
            const rolesEmbed = new EmbedBuilder().setTitle('ROLES').setDescription('Here are all the roles that were assigned:').addFields({ name: '\u200b', value: roleLines.join('\n') }).setColor(0x2b2d31);
            await ch.send({ embeds: [rolesEmbed] });

            // Payouts: split pot evenly among all winning team members (alive or dead)
            const winnersAll = game.players.filter(p => game.roles[p] && game.roles[p].team === winner);
            const survivors = winnersAll.filter(p => game.alive[p]);
            if (winnersAll.length > 0) {
                const pot = Number(game.amount) || 0;
                const share = Math.floor(pot / winnersAll.length);
                const credits = loadCredits();
                const rewardLines = [];
                for (const uid of winnersAll) {
                    const ud = getUserData(credits, uid);
                    const before = Number(ud.balance || 0);
                    addCreditPreserve(ud, share);
                    const after = Number(ud.balance || 0);
                    rewardLines.push(`<@${uid}> has ${formatFullNumber(before)} -> ${formatFullNumber(after)} social credit!`);
                }
                saveCredits(credits);
                // send summary embed announcing survivors and total winners
                const summary = new EmbedBuilder()
                    .setTitle('Payout Summary')
                    .setDescription(`${winnersAll.length} ${winner}${winnersAll.length > 1 ? 's' : ''} — Survivors: ${survivors.length}`)
                    .setColor(0x00AA00);
                await ch.send({ embeds: [summary] });
                // send rewards in chunks to avoid message length issues
                const chunkSize = 10;
                for (let i = 0; i < rewardLines.length; i += chunkSize) {
                    const slice = rewardLines.slice(i, i + chunkSize).join('\n');
                    await ch.send({ embeds: [new EmbedBuilder().setTitle('Rewards Given!').setDescription(slice).setColor(0x00AA00)] });
                }
            } else {
                await ch.send({ embeds: [new EmbedBuilder().setDescription('No winners to distribute rewards to.').setColor(0x444444)] });
            }

            await ch.send({ embeds: [new EmbedBuilder().setDescription('Good Game!').setColor(0x8888FF)] });

            // clear any server-applied timeouts we set for dead players
            try {
                if (game.serverMuted && ch && ch.guild) {
                    for (const uid of Object.keys(game.serverMuted)) {
                        try {
                            const member = await ch.guild.members.fetch(uid).catch(() => null);
                            if (member) await member.timeout(null).catch(() => null);
                        } catch (e) { console.error('Error clearing server timeout for', uid, e); }
                    }
                    game.serverMuted = {};
                }
            } catch (e) { console.error('Error during server-muted cleanup:', e); }

            // mark game finished
            game.finished = true;
            mafiaGames.set(game.id, game);
            saveMafiaGamesToFile(Object.fromEntries(mafiaGames));
            break;
        }

        // Meeting / Day phase
        game.phase = 'day';
        await ch.send({ embeds: [new EmbedBuilder().setTitle('🔔 Meeting time!').setDescription('Discuss who might be evil. Voting begins in 15 seconds.').setColor(0xFFFFAA)] });
        await sleep(15000);

        // Prepare voting buttons similar to night
        const voteRows = [];
        const vgroups = chunk(game.players.filter(p => game.alive[p]), 5);
        for (const g of vgroups) {
            const row = new ActionRowBuilder();
            for (const pid of g) {
                const user = await client.users.fetch(pid).catch(() => null);
                const label = user ? (user.username.length > 25 ? user.username.slice(0, 22) + '...' : user.username) : pid;
                const btn = new ButtonBuilder().setCustomId(`mafia_dayvote_${game.id}_${pid}`).setLabel(label).setStyle(ButtonStyle.Primary);
                row.addComponents(btn);
            }
            voteRows.push(row);
        }
        // add skip button
        const skipRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`mafia_dayvote_${game.id}_SKIP`).setLabel('Skip').setStyle(ButtonStyle.Secondary));
        voteRows.push(skipRow);

        const voteMsg = await ch.send({ embeds: [new EmbedBuilder().setDescription('🗳️ Vote for who to execute (click a button). Skip to skip execution.') .setColor(0x8866FF)], components: voteRows });
        const voteCollector = voteMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 20000 });
        game.dayVotes = {};

        voteCollector.on('collect', async inter => {
            try {
                await inter.deferReply({ ephemeral: true });
                const parts = inter.customId.split('_');
                const targetId = parts.slice(3).join('_');
                const voter = inter.user.id;
                if (!game.alive[voter]) {
                    await inter.followUp({ content: 'You are not alive and cannot vote.', ephemeral: true });
                    return;
                }
                if (game.muted && game.muted[voter]) {
                    await inter.followUp({ content: 'You are muted and cannot vote this meeting.', ephemeral: true });
                    return;
                }
                game.dayVotes[voter] = targetId;
                await inter.followUp({ content: `Your vote for ${targetId === 'SKIP' ? 'Skip' : `<@${targetId}>`} has been recorded.`, ephemeral: true });
            } catch (e) { console.error('Day vote collect error', e); }
        });

        await new Promise(res => voteCollector.on('end', res));

        // Tally day votes (consider Queen Ant weight)
        const dtally = {};
        for (const [voter, target] of Object.entries(game.dayVotes || {})) {
            const rinfo = game.roles[voter];
            let weight = 1;
            if (rinfo && rinfo.role === 'Queen Ant') weight = 3;
            dtally[target] = (dtally[target] || 0) + weight;
        }
        let lynch = null;
        let dmax = 0;
        for (const [t, c] of Object.entries(dtally)) {
            if (c > dmax) { dmax = c; lynch = t; }
        }

            if (lynch && lynch !== 'SKIP' && game.alive[lynch]) {
            game.alive[lynch] = false;
            await ch.send({ embeds: [new EmbedBuilder().setDescription(`🔪 <@${lynch}> has been executed by the meeting.`).setColor(0xAA4444)] });
        } else if (lynch === 'SKIP') {
            await ch.send({ embeds: [new EmbedBuilder().setDescription('⏭️ The meeting chose to skip execution.').setColor(0x444444)] });
        } else {
            await ch.send({ embeds: [new EmbedBuilder().setDescription('No execution occurred (no votes).').setColor(0x444444)] });
        }

        // clear one-meeting mutes
        game.muted = {};

        // loop continues
        mafiaGames.set(game.id, game);
        saveMafiaGamesToFile(Object.fromEntries(mafiaGames));
    }
}




// Predefined role mappings for the roles message
const rolesMapping = {
    '1451835444726861956': {
        '📢': 'Announcement ping 📢',
        '🔵': 'male',
        '🟣': 'female',
        '🏳️‍⚧️': 'LGBTQ+',
        '🔲': 'Plays roblox',
        '🟩': 'Plays Minecraft',
        '⚔️': 'Fighting games type player',
        '🎭': 'RP type player',
        '🎯': 'Competitive player',
        '🧱': 'Builder player',
        '🖥️': 'PC player',
        '📱': 'Mobile player',
        '🎮': 'Console player',
        '🌎': 'North America (NA)',
        '🌍': 'Europe (EU)',
        '🌏': 'Asia',
        '🌐': 'Other(world-based)',
        '🟡': '13-15',
        '🟠': '16-18',
        '🔴': '18+'
    }
};

// List of reaction emojis for the roles message
const reactionEmojis = [
    '📢',
    '🔵',
    '🟣',
    '🏳️‍⚧️',
    '🔲',
    '🟩',
    '⚔️',
    '🎭',
    '🎯',
    '🧱',
    '🖥️',
    '📱',
    '🎮',
    '🌎',
    '🌍',
    '🌏',
    '🌐',
    '🟡',
    '🟠',
    '🔴'
];

// Function to add reaction role emojis to message
async function addReactionRolesMessage() {
    const channelId = '1442700628966113391';
    const messageId = '1451835444726861956';

    try {
        const channel = await client.channels.fetch(channelId);
        if (!channel) return console.error('Channel not found');
        
        const message = await channel.messages.fetch(messageId);
        if (!message) return console.error('Message not found');

        for (const emoji of reactionEmojis) {
            try {
                // Check if bot already reacted
                const reaction = message.reactions.cache.get(emoji);
                const users = reaction ? await reaction.users.fetch() : null;
                if (!users || !users.has(client.user.id)) {
                    await message.react(emoji);
                }
            } catch (err) {
                console.error(`Error reacting with ${emoji}:`, err.message);
            }
        }

        console.log('✅ All reaction-role emojis added/verified');
    } catch (error) {
        console.error('Error adding reactions:', error.message);
    }
}

client.once('ready', async () => {
    console.log(`✅ Logged in as ${client.user.tag}`);
    console.log(`Bot is online and ready!`);
    console.log(`Bot is in ${client.guilds.cache.size} guild(s)`);
    
    // Add reaction roles to the message
    await addReactionRolesMessage();

    // Setup Daily System Button
    const dailyChannelId = '1456665162865184913';
    try {
        const channel = await client.channels.fetch(dailyChannelId);
        if (channel) {
            const messages = await channel.messages.fetch({ limit: 10 });
            const botMessages = messages.filter(m => m.author.id === client.user.id);
            if (botMessages.size === 0) {
                const row = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId('claim_daily')
                        .setLabel('Claim')
                        .setStyle(ButtonStyle.Success)
                );
                await channel.send({ content: "Dailys here!↓", components: [row] });
            }
        }
    } catch (err) {
        console.error("Error setting up daily channel:", err);
    }

    // Auto-claim background task
    setInterval(async () => {
        const data = loadCredits();
        const now = Date.now();
        const cooldown = 12 * 60 * 60 * 1000;

        for (const userId in data) {
            const userData = data[userId];
            if (userData.autoClaim) {
                const lastClaim = userData.lastDailyClaim || 0;
                if (now - lastClaim >= cooldown) {
                    // Claim logic
                    if (now - lastClaim > 36 * 60 * 60 * 1000) userData.dailyStreak = 0;
                    userData.dailyStreak = (userData.dailyStreak || 0) + 1;
                    if (userData.dailyStreak > (userData.maxDailyStreak || 0)) userData.maxDailyStreak = userData.dailyStreak;

                    const mult = Math.min(1 + (userData.dailyStreak - 1) * 2.25, 10);
                    const reward = Math.floor(5500 * mult);
                    addCreditPreserve(userData, reward);
                    userData.lastDailyClaim = now;

                    if (userData.dailyStreak >= 10) {
                        const roleId = '1456665769994752161';
                        const guild = client.guilds.cache.first();
                        if (guild) {
                            const member = await guild.members.fetch(userId).catch(() => null);
                            if (member && !member.roles.cache.has(roleId)) {
                                await member.roles.add(roleId).catch(console.error);
                            }
                        }
                    }
                    console.log(`[AutoClaim] Claimed for ${userId}: +${reward} credits`);
                }
            }
        }
        saveCredits(data);
    }, 60000); // Check every minute
});

client.on('interactionCreate', async interaction => {
    if (!interaction.isButton()) return;

    if (interaction.customId === 'claim_daily') {
        const data = loadCredits();
        const userData = getUserData(data, interaction.user.id);
        const now = Date.now();
        const cooldown = 12 * 60 * 60 * 1000; // 12 hours
        const lastClaim = userData.lastDailyClaim || 0;

        if (now - lastClaim < cooldown) {
            const timeLeft = ms(cooldown - (now - lastClaim), { long: true });
            return interaction.reply({ content: `❌ You're on cooldown! Try again in **${timeLeft}**.`, ephemeral: true });
        }

        // Streak logic
        if (now - lastClaim > 36 * 60 * 60 * 1000) {
            userData.dailyStreak = 0;
        }

        userData.dailyStreak = (userData.dailyStreak || 0) + 1;
        if (userData.dailyStreak > (userData.maxDailyStreak || 0)) {
            userData.maxDailyStreak = userData.dailyStreak;
        }

        let mult = Math.min(1 + (userData.dailyStreak - 1) * 2.25, 10);
        const reward = Math.floor(5500 * mult);

        addCreditPreserve(userData, reward);
        userData.lastDailyClaim = now;

        if (userData.dailyStreak >= 10) {
            const roleId = '1456665769994752161';
            const member = interaction.guild.members.cache.get(interaction.user.id);
            if (member && !member.roles.cache.has(roleId)) {
                await member.roles.add(roleId).catch(console.error);
            }
        }

        saveCredits(data);
        return interaction.reply({ content: `✅ Daily claimed! +**${formatAmount(reward)}** Credits\n🔥 Streak: **${userData.dailyStreak}** days\n🏆 Max Streak: **${userData.maxDailyStreak}** days`, ephemeral: true });
    }
});

client.on('messageCreate', async message => {
        if (message.author.bot) return;
        if (!message.guild) return;

        // If this user was recently clowned, reply once and remove them from the set
        try {
            if (clownedUsers.has(message.author.id)) {
                clownedUsers.delete(message.author.id);
                await message.reply('imagine getting clowned LOL <:skullflower:1455104789854552114>');
            }
        } catch (e) { console.error('Error replying to clowned user:', e); }

        // If the author was AFK and now sends a message, clear their AFK (except in whitelist channel)
        try {
            const WHITELIST_CHANNEL = '1422738645370146927';
            const afkData = loadAfk();
            if (afkData && afkData[message.author.id]) {
                if (message.channel.id !== WHITELIST_CHANNEL) {
                    const entry = afkData[message.author.id];
                    delete afkData[message.author.id];
                    saveAfk(afkData);
                    try {
                        // restore original nickname if we stored it
                        if (message.member && message.member.manageable) {
                            const original = Object.prototype.hasOwnProperty.call(entry, 'originalNick') ? entry.originalNick : null;
                            await message.member.setNickname(original).catch(() => {});
                        }
                    } catch (e) {}
                    try { await message.reply(`afk removed, welcome back <@${message.author.id}>`); } catch (e) {}
                }
            }
        } catch (e) { console.error('Error clearing AFK on user message:', e); }

        // Notify if message mentions or replies to any AFK users
        try {
            const afkData = loadAfk();
            const notified = [];
            // mentions
            for (const [,u] of message.mentions.users) {
                if (u && afkData[u.id] && u.id !== message.author.id) {
                    notified.push({ id: u.id, text: afkData[u.id].text });
                }
            }
            // reply target
            if (message.reference && message.reference.messageId) {
                try {
                    const ref = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
                    if (ref && ref.author && afkData[ref.author.id] && ref.author.id !== message.author.id) {
                        notified.push({ id: ref.author.id, text: afkData[ref.author.id].text });
                    }
                } catch (e) { }
            }
            if (notified.length > 0) {
                // dedupe by id
                const byId = {};
                for (const n of notified) byId[n.id] = n.text;
                const parts = Object.keys(byId).map(id => `<@${id}> is afk, ${byId[id]}`);
                try { await message.reply(parts.join('\n')); } catch (e) {}
            }
        } catch (e) { console.error('Error checking AFK mentions:', e); }

        // React with 🧱 any time someone writes the word 'fix' in any capitalization
        try {
            if (/\bfix\b/i.test(message.content)) {
                await message.react('🧱').catch(() => {});
            }
        } catch (e) { /* ignore reaction errors */ }

        // Leveling: award XP for any message (not only commands)
        try {
            const data = loadCredits();
            const userData = getUserData(data, message.author.id);

            if (userData.infLevels) {
                userData.level = Infinity;
                userData.xp = 0;
            }

            if (userData.level !== Infinity) {
                if (typeof userData.xp !== 'number' || Number.isNaN(userData.xp)) userData.xp = 0;
                if (typeof userData.level !== 'number' || Number.isNaN(userData.level)) userData.level = 1;
                try {
                    if (message.member && NO_XP_ROLE_ID && message.member.roles.cache.has(NO_XP_ROLE_ID)) {
                        console.log('[leveling] skipping XP for user (No-XP role):', message.author.id);
                    } else {
                        const beforeXp = userData.xp || 0;
                        userData.xp += XP_PER_MESSAGE;
                        console.log('[leveling] awarded XP', XP_PER_MESSAGE, 'to', message.author.id, 'before=', beforeXp, 'after=', userData.xp);
                    }
                } catch (e) {
                    userData.xp += XP_PER_MESSAGE;
                    console.log('[leveling] awarded XP (fallback) to', message.author.id, 'now xp=', userData.xp);
                }

                const xpNeeded = getXPForNextLevel(userData.level);
                if (userData.xp >= xpNeeded) {
                    userData.xp -= xpNeeded;
                    userData.level += 1;
                    const level = userData.level;
                    const totalXp = Math.floor(100 * ((level - 1) * level / 2) + (userData.xp || 0));
                    const xpToNext = Math.max(0, getXPForNextLevel(level) - (userData.xp || 0));
                    try {
                        console.log('[leveling] user leveled up', message.author.id, 'newLevel=', level);
                        const levelCh = await client.channels.fetch('1447033631821267059').catch(() => null);
                        if (levelCh) {
                            const emb = new EmbedBuilder()
                                .setTitle('✨ Level up!')
                                .setDescription(`Well done, ${message.author.username}, you have reached level ${level}!`)
                                .setColor(0xFFD700)
                                .addFields({ name: '\u200b', value: `\n**You now have the Server Level ${level} Role!**` });

                            if (level % 15 === 0) {
                                const milestoneMap = {
                                    15: { reward: 1500000, roles: ['1460796882983850188'] },
                                    30: { reward: 5000000, roles: ['1460797095651840071'] },
                                    45: { reward: 15000000, roles: ['1460797145249747044','1460782249116045434'] },
                                    60: { reward: 50000000, roles: ['1460797207849599271'] },
                                };
                                const m = milestoneMap[level];
                                if (m) {
                                    addCreditPreserve(userData, m.reward);
                                    for (const rid of m.roles) {
                                        try { if (message.member && message.guild) message.member.roles.add(rid).catch(() => {}); } catch(e){}
                                    }
                                }
                            }

                            try { await levelCh.send({ content: `<@${message.author.id}>`, embeds: [emb] }); } catch (e) { console.error('Error sending level up embed:', e); }
                        }
                    } catch (err) { console.error('Level up handling error:', err); }
                }
            }
            try { saveCredits(data); console.log('[leveling] saved credits after XP change for', message.author.id); } catch (e) { console.error('Error saving credits after leveling:', e); }
        } catch (e) { console.error('Leveling error:', e); }

        if (!message.content.startsWith('$')) return;

        const data = loadCredits();
        const args = message.content.slice(1).trim().split(/ +/);
        const command = args.shift().toLowerCase();
        console.log(`[cmd] Detected command: ${command} args=${JSON.stringify(args)} from ${message.author.username}(${message.author.id}) in ${message.guild ? message.guild.name : 'DM'}`);
        const userData = getUserData(data, message.author.id);

        // Commands restricted to users with the PAGE9 role (or any role named 'Member')
        const PAGE9_ROLE_ID = '1422694887140364391';
        const PAGE9_COMMANDS = new Set([
            'smashorpass','hug','kiss','cuddle','snuggle','holdhands','pat','boop','poke','lick',
            'askdate','askmarry','breakup','divorce','relationship',
            'ship','lovecalc','comp','soulmate','crushmeter','matchmake','randomdate','lovequote'
        ]);

        if (PAGE9_COMMANDS.has(command)) {
            try {
                const member = message.member;
                const memberRole = message.guild.roles.cache.find(r => r.name.toLowerCase() === 'member');
                const hasMemberRole = memberRole ? member.roles.cache.has(memberRole.id) : false;
                const hasPage9Role = member.roles.cache.has(PAGE9_ROLE_ID);
                const hasAdmin = member.roles.cache.has(ADMIN_ROLE_ID);
                // Debug log to help diagnose role-check issues
                console.log(`[PAGE9 CHECK] user=${message.author.id} hasPage9Role=${hasPage9Role} hasMemberRole=${hasMemberRole} hasAdmin=${hasAdmin} memberRoles=${Array.from(member.roles.cache.keys()).join(',')}`);
                if (!hasPage9Role && !hasMemberRole && !hasAdmin) {
                    return message.reply('❌ You need the special access role (or the Member role) to use that command.');
                }
            } catch (e) { /* ignore */ }
        }

    // ===== PUBLIC COMMANDS (NO ROLE CHECK) =====
    
    // AFK command: `$afk <text>`
    if (command === 'afk') {
        const text = args.join(' ').trim() || 'AFK';
        try {
            const afkData = loadAfk();
            // capture original nickname to restore later
            const originalNick = message.member ? message.member.nickname || null : null;
            afkData[message.author.id] = { text, since: Date.now(), originalNick };
            saveAfk(afkData);
            // try to set nickname with [AFK] prefix if possible
            try {
                if (message.member && message.member.manageable) {
                    const newNick = `[AFK] ${originalNick || message.author.username}`.slice(0, 32);
                    await message.member.setNickname(newNick).catch(() => {});
                }
            } catch (e) {}
            return message.reply(`You are now AFK: ${text}`);
        } catch (e) {
            console.error('Error setting AFK:', e);
            return message.reply('Failed to set AFK.');
        }
    }

    // Admin AFK management commands
    if (command === 'afklist') {
        try {
            const member = message.member;
            if (!member || !member.roles.cache.has(ADMIN_ROLE_ID)) return message.reply('❌ You do not have permission to use this command.');
            const afkData = loadAfk();
            const keys = Object.keys(afkData || {});
            if (keys.length === 0) return message.reply('No users are currently AFK.');
            const embed = new EmbedBuilder().setTitle('AFK Users').setColor(0xAAAAAA);
            let desc = '';
            for (const id of keys) {
                const e = afkData[id] || {};
                const since = e && e.since ? new Date(e.since).toLocaleString() : 'unknown';
                desc += `<@${id}> — ${e.text || 'AFK'} (since ${since})\n`;
            }
            embed.setDescription(desc);
            return message.channel.send({ embeds: [embed] });
        } catch (e) {
            console.error('Error in afklist:', e);
            return message.reply('Failed to list AFK users.');
        }
    }

    if (command === 'afkremove') {
        try {
            const member = message.member;
            if (!member || !member.roles.cache.has(ADMIN_ROLE_ID)) return message.reply('❌ You do not have permission to use this command.');
            const targetUser = message.mentions.users.first() || (args[0] ? { id: args[0] } : null);
            if (!targetUser || !targetUser.id) return message.reply('Usage: $afkremove <@user|id>');
            const afkData = loadAfk();
            if (!afkData[targetUser.id]) return message.reply('That user is not marked AFK.');
            const entry = afkData[targetUser.id];
            delete afkData[targetUser.id];
            saveAfk(afkData);
            try {
                const tmember = await message.guild.members.fetch(targetUser.id).catch(() => null);
                if (tmember && tmember.manageable) {
                    const original = Object.prototype.hasOwnProperty.call(entry, 'originalNick') ? entry.originalNick : null;
                    await tmember.setNickname(original).catch(() => {});
                }
            } catch (e) {}
            return message.reply(`Removed AFK for <@${targetUser.id}>.`);
        } catch (e) {
            console.error('Error in afkremove:', e);
            return message.reply('Failed to remove AFK.');
        }
    }

    if (command === 'sacrifice' || command === 'sac') {
        const uid = message.author.id;
        const amount = parseAbbreviatedNumber(args[0]);

        if (isNaN(amount) || amount <= 0) {
            return message.reply("Usage: `$sac <amount>`");
        }

        if (userData.balance < amount) {
            return message.reply("You don't have enough credits to sacrifice.");
        }

        addCreditPreserve(userData, -amount);
        saveCredits(data);

        // Load existing sac data
        let sacData;
        try {
            sacData = JSON.parse(fs.readFileSync("./sac.json", "utf8"));
        } catch {
            sacData = { spinsLeft: 0, buffs: {}, lastSaccer: "None", amount: 0 };
        }

        if (!sacData.buffs) sacData.buffs = {};

        // Use the base chances from the requirement
        const baseRarityChances = {
            "Apotheotic": 0.0001, "Eternal": 0.0003, "Galactic": 0.0007, "Ethereal": 0.0015,
            "Transcendent": 0.003, "Seraphic": 0.006, "Celestial": 0.008, "Astral": 0.009,
            "Omnipotent": 0.01, "Supreme": 0.02, "Divine": 0.04, "Fabled": 0.08,
            "Omega": 0.15, "Super": 0.30, "Ultra": 0.60, "Mythic": 1.2,
            "Legendary": 2.5, "Epic": 5, "Rare": 10, "Unusual": 18, "Common": 61.07
        };

        const bonusPerCredit = 0.035; 
        const bonusGain = Math.max(amount, 100) * bonusPerCredit;

        for (const rarity of Object.keys(baseRarityChances)) {
            if (!sacData.buffs[rarity]) sacData.buffs[rarity] = 0;
            const rarityBonus = bonusGain * (baseRarityChances[rarity] / baseRarityChances["Common"]);
            sacData.buffs[rarity] += rarityBonus;
            if (sacData.buffs[rarity] > 80) sacData.buffs[rarity] = 80;
        }

        sacData.spinsLeft = 10;
        sacData.lastSaccer = message.author.username;
        sacData.amount = amount;
        sacData.lastSac = { user: uid, amount, bonusGain };

        fs.writeFileSync("./sac.json", JSON.stringify(sacData, null, 2));

        const commonBase = baseRarityChances['Common'] || 0;
        const commonBoost = Math.max(0, bonusGain || 0);
        const commonMultiplier = commonBase > 0 ? ((commonBase + commonBoost) / commonBase) : 1;
        const finalThreeX = (commonMultiplier * 3).toFixed(2);

        const embed = new EmbedBuilder()
            .setColor("#ffaa00")
            .setTitle("Sacrifice Complete")
            .setDescription(
                `You sacrificed **${formatAmount(amount)} credits**!\n` +
                `**FRENZY Multiplier** x${finalThreeX}\n` +
                `**Duration:** 10 spins (global)`
            );

        saveCredits(data);
        return message.reply({ embeds: [embed] });
    }

    if (command === 'unsac') {
        const isAdmin = message.member.roles.cache.has('1422695125355724890');
        const rownerRoles = ['1422695021752352860', '1442675108027174953'];
        const isRowner = message.member.roles.cache.some(role => rownerRoles.includes(role.id));
        
        if (!isAdmin && !isRowner) return message.reply("❌ Only admins and owners can use this command.");

        const sacData = { spinsLeft: 0, buffs: {}, lastSaccer: "None", amount: 0 };
        fs.writeFileSync("./sac.json", JSON.stringify(sacData, null, 2));
        message.reply("✅ Current Luck Frenzy has been cleared!");
        return;
    }

    // $dabup: ask a user to dab up the requester
    if (command === 'dabup') {
        const target = message.mentions.members.first() || (args[0] ? await message.guild.members.fetch(args[0]).catch(() => null) : null);
        if (!target) return message.reply('Usage: $dabup @user');
        if (target.id === message.author.id) return message.reply("You can't dab yourself.");

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('dabup_yes').setLabel('hell yeah').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('dabup_no').setLabel('nah fool...').setStyle(ButtonStyle.Danger)
        );

        const prompt = await message.channel.send({ content: `<@${target.id}>, <@${message.author.id}> says: finna dab me up?`, components: [row] });
        let resolved = false;
        const collector = prompt.createMessageComponentCollector({ componentType: ComponentType.Button, time: 60000 });

        collector.on('collect', async i => {
            if (i.user.id !== target.id) return i.reply({ content: 'Only the invited user can respond.', ephemeral: true });
            resolved = true;
            try { await i.update({ components: [] }); } catch (e) {}

            if (i.customId === 'dabup_yes') {
                // ping both with image
                const gif = 'https://media1.giphy.com/media/v1.Y2lkPTc5MGI3NjExaTd5OGpmdDU4dGxrdWd1NWNxb2oxMzdiODg2amtscnc1NG95dnowaSZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/r1gm9sJb4VdfWvHJ5i/giphy.gif';
                try {
                    await message.channel.send({ content: `<@${message.author.id}> <@${target.id}>`, embeds: [new EmbedBuilder().setImage(gif)] });
                } catch (e) { console.error('dabup send error', e); }
            } else {
                // declined: ping requester
                try { await message.channel.send(`<@${message.author.id}>, finna take that?`); } catch (e) { console.error('dabup decline send error', e); }
            }
            collector.stop();
        });

        collector.on('end', (_, reason) => {
            if (!resolved) {
                try { prompt.edit({ components: [] }); } catch (e) {}
                message.channel.send('⏲️ The dab request timed out.');
            }
        });
        return;
    }

    if (command === 'duel') {
        // Usage: $duel @user [amount]
        const target = message.mentions.members.first();
        if (!target) return message.reply('Usage: `$duel @user [amount]`');
        if (target.id === message.author.id) return message.reply("You can't duel yourself.");

        // parse optional stake amount (args[1])
        const starterIsAdmin = message.member.roles.cache.has(ADMIN_ROLE_ID);
        const stakeArg = args[1];
        let stakePerPlayer = parseAbbreviatedNumber(stakeArg);
        if (isNaN(stakePerPlayer) || stakePerPlayer <= 0) stakePerPlayer = starterIsAdmin ? 1000000 : 10000;

        // ensure starter has enough credits
        const creditsDataCheck = loadCredits();
        const starterDataCheck = getUserData(creditsDataCheck, message.author.id);
        if (!starterIsAdmin && (starterDataCheck.balance ?? 0) < stakePerPlayer) return message.reply("❌ You don't have enough credits to stake that amount.");

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('duel_accept').setLabel('Accept').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('duel_refuse').setLabel('Refuse').setStyle(ButtonStyle.Danger)
        );

        const challengeMsg = await message.channel.send({ content: `<@${message.author.id}> has challenged <@${target.id}> to a duel!`, components: [row] });

        const acceptCollector = challengeMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 30000 });
        let accepted = false;
        let reward = 0; // declared here so both collectors/handlers can access

        acceptCollector.on('collect', async i => {
            if (i.user.id !== target.id) return i.reply({ content: 'Only the challenged user can respond.', ephemeral: true });
            if (i.customId === 'duel_refuse') {
                accepted = false;
                await i.update({ content: `<@${target.id}> refused the duel.`, components: [] });
                acceptCollector.stop('refused');
                return;
            }
            if (i.customId === 'duel_accept') {
                // ensure target has enough credits to match the stake
                const credits = loadCredits();
                const targetDataCheck = getUserData(credits, target.id);
                const targetIsAdmin = (target.roles && target.roles.cache.has && target.roles.cache.has(ADMIN_ROLE_ID));
                if (!targetIsAdmin && (targetDataCheck.balance ?? 0) < stakePerPlayer) {
                    await i.update({ content: `<@${target.id}> does not have enough credits to accept this duel.`, components: [] });
                    accepted = false;
                    acceptCollector.stop('refused');
                    return;
                }

                // Deduct stakes from both players and set reward pot
                try {
                    const credits2 = loadCredits();
                    const aData = getUserData(credits2, message.author.id);
                    const bData = getUserData(credits2, target.id);
                    addCreditPreserve(aData, -stakePerPlayer);
                    addCreditPreserve(bData, -stakePerPlayer);
                    saveCredits(credits2);
                } catch (e) { console.error('Error deducting duel stakes:', e); }

                // reward pot paid to winner
                reward = stakePerPlayer * 2;

                accepted = true;
                await i.update({ content: `<@${target.id}> accepted the duel! Preparing... (Stake: ${formatAmount(stakePerPlayer)} each)`, components: [] });
                acceptCollector.stop('accepted');
                return;
            }
        });

        acceptCollector.on('end', async (_, reason) => {
            if (!accepted) return;
            try {
                // Initialize duel state
                const A = message.member;
                const B = target;

                const state = {
                    [A.id]: { bullets: 0, blocks: 0, name: A.user.username },
                    [B.id]: { bullets: 0, blocks: 0, name: B.user.username }
                };

                const maxBullets = 5;
                const maxBlocks = 5;

            const actionRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('duel_load').setLabel('Load').setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId('duel_shoot').setLabel('Shoot').setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setCustomId('duel_block').setLabel('Block').setStyle(ButtonStyle.Secondary)
            );

            let round = 1;
            let finished = false;

            // ensure duel stats exist
            const data = loadCredits();
            getUserData(data, A.id);
            getUserData(data, B.id);

            while (!finished) {
                try {
                // Normalize numeric state to avoid accidental string values
                for (const pid of [A.id, B.id]) {
                    state[pid].bullets = Number(state[pid].bullets || 0);
                    state[pid].blocks = Number(state[pid].blocks || 0);
                }
                const aBul = Number(state[A.id].bullets || 0);
                const aBlk = Number(state[A.id].blocks || 0);
                const bBul = Number(state[B.id].bullets || 0);
                const bBlk = Number(state[B.id].blocks || 0);

                const embed = new EmbedBuilder()
                    .setTitle(`🤺 Dueling Minigame — Round ${round}`)
                    .setDescription(`Make your choice, duelists!`)
                    .addFields(
                        { name: `${A.user.username}`, value: `Remaining — Bullets: ${Math.max(0, maxBullets - aBul)} • Blocks: ${Math.max(0, maxBlocks - aBlk)}\nCurrent — Bullets: ${aBul} • Blocks: ${aBlk}`, inline: true },
                        { name: `${B.user.username}`, value: `Remaining — Bullets: ${Math.max(0, maxBullets - bBul)} • Blocks: ${Math.max(0, maxBlocks - bBlk)}\nCurrent — Bullets: ${bBul} • Blocks: ${bBlk}`, inline: true }
                    )
                    .setColor(0x8B4513)
                    .setFooter({ text: `Reward: ${formatAmount(reward)}` });

                const duelMsg = await message.channel.send({ embeds: [embed], components: [actionRow] });

                const choices = {};

                const filter = inter => {
                    if (inter.user.bot) return false;
                    return inter.user.id === A.id || inter.user.id === B.id;
                };

                const collector = duelMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 20000, filter });

                // Robustly acknowledge interactions to avoid "Interaction failed" errors
                const safeAck = async (interaction, content) => {
                    try {
                        await interaction.reply({ content, ephemeral: true });
                        return;
                    } catch (err) {
                        try { if (!interaction.deferred) await interaction.deferReply({ ephemeral: true }); } catch (e) {}
                        try { await interaction.followUp({ content, ephemeral: true }); } catch (e) {}
                    }
                };

                collector.on('collect', async i => {
                    try {
                        if (i.user.id !== A.id && i.user.id !== B.id) return safeAck(i, 'You are not part of this duel.');
                        if (choices[i.user.id]) return safeAck(i, `You already chose ${choices[i.user.id]}.`);

                        const choice = i.customId === 'duel_load' ? 'load' : i.customId === 'duel_shoot' ? 'shoot' : 'block';
                        choices[i.user.id] = choice;

                        // Show immediate feedback including expected resource change
                        try {
                            if (choice === 'block') {
                                const cur = Number(state[i.user.id].blocks || 0);
                                const willHave = Math.min(maxBlocks, cur + 1);
                                const remaining = Math.max(0, maxBlocks - cur);
                                await safeAck(i, `You chose block. Remaining blocks: ${remaining} | Current blocks after action: ${willHave}`);
                            } else if (choice === 'load') {
                                const cur = Number(state[i.user.id].bullets || 0);
                                const willHave = Math.min(maxBullets, cur + 1);
                                const remaining = Math.max(0, maxBullets - cur);
                                await safeAck(i, `You chose load. Remaining bullets: ${remaining} | Current bullets after action: ${willHave}`);
                            } else {
                                await safeAck(i, `You chose ${choice}.`);
                            }
                        } catch (e) { console.error('SafeAck error:', e); }

                        if (choices[A.id] && choices[B.id]) {
                            collector.stop('both');
                        }
                    } catch (err) {
                        console.error('Duel collect error:', err);
                        try { await i.reply({ content: 'Error processing choice.', ephemeral: true }); } catch (e) {}
                    }
                });

                // wait for choices or timeout
                const endReason = await new Promise(resolve => collector.on('end', (_, reason) => resolve(reason)));

                // If no choice, default to 'block'
                if (!choices[A.id]) choices[A.id] = 'block';
                if (!choices[B.id]) choices[B.id] = 'block';

                // Determine effective actions considering resources
                const eff = {};
                for (const pid of [A.id, B.id]) {
                    const ch = choices[pid];
                    const st = state[pid];
                    if (ch === 'shoot') {
                        if ((st.bullets || 0) > 0) {
                            eff[pid] = 'shoot';
                        } else {
                            eff[pid] = 'click'; // no bullet
                        }
                    } else if (ch === 'load') {
                        eff[pid] = 'load';
                    } else if (ch === 'block') {
                        // clicking block always attempts to block (gains a block)
                        eff[pid] = 'block';
                    } else eff[pid] = 'none';
                }

                const pa = eff[A.id];
                const pb = eff[B.id];

                // Narrative pieces
                const aName = `<@${A.id}>`;
                const bName = `<@${B.id}>`;

                // Resolve
                // Helper to award and update stats
                const awardWinner = async (winnerId, kind) => {
                    try {
                        const data2 = loadCredits();
                        const winnerData = getUserData(data2, winnerId);
                        if (!winnerData.duelStats) winnerData.duelStats = { wins: 0, draws: 0, perfectDraws: 0, streak: 0, bestStreak: 0 };
                        winnerData.duelStats.wins = (winnerData.duelStats.wins || 0) + 1;
                        winnerData.duelStats.streak = (winnerData.duelStats.streak || 0) + 1;
                        if (winnerData.duelStats.streak > (winnerData.duelStats.bestStreak || 0)) winnerData.duelStats.bestStreak = winnerData.duelStats.streak;
                        addCreditPreserve(winnerData, reward);
                        saveCredits(data2);
                        await message.channel.send(`<@${winnerId}> wins the duel! Awarded ${formatAmount(reward)}.`);
                    } catch (e) {
                        console.error('Error awarding duel winner:', e);
                    }
                };

                const recordDraw = async (perfect) => {
                    try {
                        const data2 = loadCredits();
                        const aData = getUserData(data2, A.id);
                        const bData = getUserData(data2, B.id);
                        if (!aData.duelStats) aData.duelStats = { wins: 0, draws: 0, perfectDraws: 0, streak: 0, bestStreak: 0 };
                        if (!bData.duelStats) bData.duelStats = { wins: 0, draws: 0, perfectDraws: 0, streak: 0, bestStreak: 0 };
                        aData.duelStats.draws = (aData.duelStats.draws || 0) + 1;
                        bData.duelStats.draws = (bData.duelStats.draws || 0) + 1;
                        aData.duelStats.streak = 0;
                        bData.duelStats.streak = 0;
                        if (perfect) {
                            aData.duelStats.perfectDraws = (aData.duelStats.perfectDraws || 0) + 1;
                            bData.duelStats.perfectDraws = (bData.duelStats.perfectDraws || 0) + 1;
                            await message.channel.send('⚔️ Perfect Draw! A true high-noon standoff.');
                        } else {
                            await message.channel.send('🤝 The duel ends in a draw.');
                        }
                        saveCredits(data2);
                    } catch (e) { console.error('Error recording draw:', e); }
                };

                // Implement resolution rules: apply gains first so load/block are immediate
                if (pa === 'load') state[A.id].bullets = Math.min(maxBullets, Number(state[A.id].bullets || 0) + 1);
                if (pa === 'block') state[A.id].blocks = Math.min(maxBlocks, Number(state[A.id].blocks || 0) + 1);
                if (pb === 'load') state[B.id].bullets = Math.min(maxBullets, Number(state[B.id].bullets || 0) + 1);
                if (pb === 'block') state[B.id].blocks = Math.min(maxBlocks, Number(state[B.id].blocks || 0) + 1);

                // Recompute effective actions after gains
                const effAfter = {};
                for (const pid of [A.id, B.id]) {
                    const ch = choices[pid];
                    const st = state[pid];
                    if (ch === 'shoot') {
                        effAfter[pid] = (Number(st.bullets || 0) > 0) ? 'shoot' : 'click';
                    } else if (ch === 'load') effAfter[pid] = 'load';
                    else if (ch === 'block') effAfter[pid] = 'block';
                    else effAfter[pid] = 'none';
                }

                const pa2 = effAfter[A.id];
                const pb2 = effAfter[B.id];

                const aHasBullet2 = Number(state[A.id].bullets || 0) > 0;
                const bHasBullet2 = Number(state[B.id].bullets || 0) > 0;

                // Both shoot
                if (pa2 === 'shoot' && pb2 === 'shoot') {
                    if (aHasBullet2 && bHasBullet2) {
                        state[A.id].bullets = Math.max(0, Number(state[A.id].bullets || 0) - 1);
                        state[B.id].bullets = Math.max(0, Number(state[B.id].bullets || 0) - 1);
                        const perfect = (Number(state[A.id].blocks || 0) === 0 && Number(state[B.id].blocks || 0) === 0);
                        await message.channel.send(`💥 Both guns fire at once — dust settles...`);
                        await recordDraw(perfect);
                        finished = true;
                    } else if (aHasBullet2 && !bHasBullet2) {
                        state[A.id].bullets = Math.max(0, Number(state[A.id].bullets || 0) - 1);
                        await message.channel.send(`${aName} fires but ${bName} clicks — ${aName} wins!`);
                        await awardWinner(A.id, 'win');
                        finished = true;
                    } else if (!aHasBullet2 && bHasBullet2) {
                        state[B.id].bullets = Math.max(0, Number(state[B.id].bullets || 0) - 1);
                        await message.channel.send(`${bName} fires but ${aName} clicks — ${bName} wins!`);
                        await awardWinner(B.id, 'win');
                        finished = true;
                    } else {
                        await message.channel.send(`😬 Both guns click... nothing happens.`);
                    }
                } else if (pa2 === 'shoot' && pb2 !== 'shoot') {
                    if (aHasBullet2) {
                        state[A.id].bullets = Math.max(0, Number(state[A.id].bullets || 0) - 1);
                        if (pb2 === 'block' && Number(state[B.id].blocks || 0) > 0) {
                            state[B.id].blocks = Math.max(0, Number(state[B.id].blocks || 0) - 1);
                            await message.channel.send(`🛡️ ${bName} blocks ${aName}'s shot!`);
                        } else {
                            await message.channel.send(`${aName} fires while ${bName} is unarmed — ${aName} wins! 💥`);
                            await awardWinner(A.id, 'win');
                            finished = true;
                        }
                    } else {
                        await message.channel.send(`${aName} clicks — nothing happens.`);
                    }
                } else if (pb2 === 'shoot' && pa2 !== 'shoot') {
                    if (bHasBullet2) {
                        state[B.id].bullets = Math.max(0, Number(state[B.id].bullets || 0) - 1);
                        if (pa2 === 'block' && Number(state[A.id].blocks || 0) > 0) {
                            state[A.id].blocks = Math.max(0, Number(state[A.id].blocks || 0) - 1);
                            await message.channel.send(`🛡️ ${aName} blocks ${bName}'s shot!`);
                        } else {
                            await message.channel.send(`${bName} fires while ${aName} is unarmed — ${bName} wins! 💥`);
                            await awardWinner(B.id, 'win');
                            finished = true;
                        }
                    } else {
                        await message.channel.send(`${bName} clicks — nothing happens.`);
                    }
                } else {
                    // No one shot; describe state (loads/blocks/clicks)
                    if (pa === 'load' && pb === 'load') {
                        await message.channel.send(`${aName} and ${bName} both load — chambers fill.`);
                    } else if (pa === 'block' && pb === 'block') {
                        await message.channel.send(`${aName} and ${bName} both raise their guards and gain a block.`);
                    } else if (pa === 'load' && pb === 'block') {
                        await message.channel.send(`${aName} loads; ${bName} gains a block.`);
                    } else if (pa === 'block' && pb === 'load') {
                        await message.channel.send(`${bName} loads; ${aName} gains a block.`);
                    } else if (pa2 === 'click' && pb2 === 'block') {
                        await message.channel.send(`${aName} clicks; ${bName} gains a block.`);
                    } else if (pa2 === 'block' && pb2 === 'click') {
                        await message.channel.send(`${bName} clicks; ${aName} gains a block.`);
                    } else {
                        await message.channel.send('Round resolved.');
                    }
                }

                    round++;
                    const aCurB = Number(state[A.id].bullets || 0);
                    const aCurBlk = Number(state[A.id].blocks || 0);
                    const bCurB = Number(state[B.id].bullets || 0);
                    const bCurBlk = Number(state[B.id].blocks || 0);
                    const statusEmbed = new EmbedBuilder()
                        .setTitle('⚔️ Duel Status')
                        .addFields(
                            { name: `${A.user.username}`, value: `Remaining — Bullets: ${Math.max(0, maxBullets - aCurB)} • Blocks: ${Math.max(0, maxBlocks - aCurBlk)}\nCurrent — Bullets: ${aCurB} • Blocks: ${aCurBlk}`, inline: true },
                            { name: `${B.user.username}`, value: `Remaining — Bullets: ${Math.max(0, maxBullets - bCurB)} • Blocks: ${Math.max(0, maxBlocks - bCurBlk)}\nCurrent — Bullets: ${bCurB} • Blocks: ${bCurBlk}`, inline: true }
                        )
                        .setColor(0x8B4513);
                    await message.channel.send({ embeds: [statusEmbed] });
                    await sleep(1000);
                } catch (errLoop) {
                        try {
                            console.error('Error in duel round:', errLoop, errLoop && errLoop.stack);
                            // include some runtime state to help debug; guard optionally-scoped variables
                            const safeChoices = (typeof choices !== 'undefined') ? choices : null;
                            console.error('Duel state snapshot:', { round, A: A?.id, B: B?.id, state, choices: safeChoices });
                        } catch (ee) { console.error('Error logging duel error context:', ee); }
                    try {
                        const errEmb = new EmbedBuilder()
                            .setTitle('⚠️ Duel Error')
                            .setDescription('An error occurred during the duel round. Check bot console for details.')
                            .addFields(
                                { name: 'Error', value: (errLoop && errLoop.message) ? errLoop.message.substring(0, 1024) : 'Unknown', inline: false }
                            ).setColor(0xFF5555);
                        await message.channel.send({ embeds: [errEmb] });
                    } catch (e) {
                        try { await message.channel.send('⚠️ An error occurred during the duel round. Aborting.'); } catch (__) {}
                    }
                    finished = true;
                }
            }

            return;
            } catch (e) {
                console.error('Duel handler error:', e);
                try { await message.channel.send('⚠️ An unexpected error occurred while running the duel.'); } catch (__) {}
                return;
            }
        });
    }

    if (command === 'mafia') {
        const stake = parseAbbreviatedNumber(args[0]);
        if (isNaN(stake) || stake <= 0) return message.reply('Usage: `$mafia <amount>`');

        const gameId = Date.now().toString();
        const creatorId = message.author.id;
        const game = {
            id: gameId,
            guildId: message.guild.id,
            channelId: message.channel.id,
            creator: creatorId,
            amount: stake,
            players: [creatorId],
            started: false,
            messageId: null,
            createdAt: Date.now()
        };

        mafiaGames.set(gameId, game);
        saveMafiaGamesToFile(Object.fromEntries(mafiaGames));

        const makeLobbyEmbed = async (g) => {
            const emb = new EmbedBuilder()
                .setTitle('MAFIA!')
                .setDescription(`Click the Join button for a chance to participate and win **${formatAmount(g.amount)}** credits!\n\nThere is a player limit of 15.\nThe first 3 players and the person who started this game are guaranteed priority.\nRemaining spots will be filled randomly.`)
                .setColor(0x2b2d31)
                .setFooter({ text: `Game ID: ${g.id}` });

            const playerLines = [];
            for (const pid of g.players) {
                try { playerLines.push(`<@${pid}>`); } catch (e) { playerLines.push(pid); }
            }
            emb.addFields({ name: `Players (${g.players.length}/15)`, value: playerLines.join('\n') || 'No players yet', inline: false });
            return emb;
        };

        const joinBtn = new ButtonBuilder().setCustomId(`mafia_join_${gameId}`).setLabel('Join').setStyle(ButtonStyle.Success);
        const leaveBtn = new ButtonBuilder().setCustomId(`mafia_leave_${gameId}`).setLabel('Leave').setStyle(ButtonStyle.Danger);
        const startBtn = new ButtonBuilder().setCustomId(`mafia_start_${gameId}`).setLabel('Start').setStyle(ButtonStyle.Primary);
        const row = new ActionRowBuilder().addComponents(joinBtn, leaveBtn, startBtn);

        const lobbyEmbed = await makeLobbyEmbed(game);
        const lobbyMsg = await message.channel.send({ embeds: [lobbyEmbed], components: [row] });
        game.messageId = lobbyMsg.id;
        mafiaGames.set(gameId, game);
        saveMafiaGamesToFile(Object.fromEntries(mafiaGames));

        const collector = lobbyMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 5 * 60 * 1000 });

        const updateLobby = async (g) => {
            try {
                const emb = await makeLobbyEmbed(g);
                // rebuild components; disable start if not creator
                const j = new ButtonBuilder().setCustomId(`mafia_join_${g.id}`).setLabel('Join').setStyle(ButtonStyle.Success);
                const l = new ButtonBuilder().setCustomId(`mafia_leave_${g.id}`).setLabel('Leave').setStyle(ButtonStyle.Danger);
                const s = new ButtonBuilder().setCustomId(`mafia_start_${g.id}`).setLabel('Start').setStyle(ButtonStyle.Primary);
                if (g.started) {
                    j.setDisabled(true); l.setDisabled(true); s.setDisabled(true);
                }
                if ((g.players && g.players.length >= 15) && !g.started) {
                    j.setDisabled(true);
                }
                const r = new ActionRowBuilder().addComponents(j, l, s);
                const ch = await client.channels.fetch(g.channelId);
                if (!ch) return;
                const m = await ch.messages.fetch(g.messageId);
                if (!m) return;
                await m.edit({ embeds: [emb], components: [r] });
            } catch (e) { console.error('Error updating mafia lobby:', e); }
        };

        collector.on('collect', async i => {
            if (!i || !i.customId) return;
            if (i.user.bot) return i.reply({ content: 'Bots cannot join.', ephemeral: true });
            const parts = i.customId.split('_');
            if (parts.length < 3) return;
            const action = parts[1];
            const id = parts.slice(2).join('_');
            if (id !== gameId) return;
            const g = mafiaGames.get(gameId);
            if (!g) return i.reply({ content: 'Game not found.', ephemeral: true });

            if (action === 'join') {
                if (g.started) return i.reply({ content: 'Game already started.', ephemeral: true });
                if ((g.players.length || 0) >= 15) return i.reply({ content: 'The Mafia lobby is full (15 players).', ephemeral: true });
                if (!g.players.includes(i.user.id)) {
                    g.players.push(i.user.id);
                    mafiaGames.set(gameId, g);
                    saveMafiaGamesToFile(Object.fromEntries(mafiaGames));
                    await i.reply({ content: `You joined the Mafia lobby. (${g.players.length} players)`, ephemeral: true });
                    await updateLobby(g);
                } else {
                    await i.reply({ content: 'You are already in the lobby.', ephemeral: true });
                }
                return;
            }

            if (action === 'leave') {
                if (g.started) return i.reply({ content: 'Game already started.', ephemeral: true });
                const idx = g.players.indexOf(i.user.id);
                if (idx !== -1) {
                    g.players.splice(idx, 1);
                    mafiaGames.set(gameId, g);
                    saveMafiaGamesToFile(Object.fromEntries(mafiaGames));
                    await i.reply({ content: `You left the Mafia lobby. (${g.players.length} players)`, ephemeral: true });
                    await updateLobby(g);
                } else {
                    await i.reply({ content: 'You are not in the lobby.', ephemeral: true });
                }
                return;
            }

            if (action === 'start') {
                if (i.user.id !== g.creator) return i.reply({ content: 'Only the creator can start the game.', ephemeral: true });
                if (g.started) return i.reply({ content: 'Game already started.', ephemeral: true });
                if (g.players.length < 3) return i.reply({ content: 'At least 3 players are required to start Mafia.', ephemeral: true });

                // assign roles
                g.roles = pickRolesForPlayers(g.players.slice());
                g.alive = {};
                for (const p of g.players) g.alive[p] = true;
                g.started = true;
                mafiaGames.set(gameId, g);
                saveMafiaGamesToFile(Object.fromEntries(mafiaGames));
                await i.reply({ content: `Game starting with ${g.players.length} players! Players must click the 'Reveal Role' button to privately view their assigned role.`, ephemeral: true });
                await updateLobby(g);

                // Send a channel message with a Reveal Role button — players click to get an ephemeral private reveal
                const ch = await client.channels.fetch(g.channelId).catch(() => null);
                if (ch) {
                    const revealRow = new ActionRowBuilder().addComponents(
                        new ButtonBuilder().setCustomId(`mafia_reveal_${g.id}`).setLabel('Reveal Role').setStyle(ButtonStyle.Primary)
                    );
                    const revealMsg = await ch.send({ content: 'Click the button below to privately reveal your role (ephemeral). Do NOT reveal your role to others.', components: [revealRow] });
                    const revealCollector = revealMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 10 * 60 * 1000 });
                    revealCollector.on('collect', async ri => {
                        try {
                            if (!g.players.includes(ri.user.id)) return ri.reply({ content: 'You are not a player in this game.', ephemeral: true });
                            const info = g.roles[ri.user.id];
                            if (!info) return ri.reply({ content: 'Role not found.', ephemeral: true });
                            await ri.reply({ content: `You have been assigned the role **${info.role}** (Team: **${info.team}**) for Mafia game ${g.id}. Night and day actions will be handled in the channel <#${g.channelId}>. Do NOT reveal your role.`, ephemeral: true });
                        } catch (e) { console.error('reveal collect error', e); }
                    });
                }

                // start the game loop (async)
                (async () => {
                    try {
                        await runGameLoop(g);
                    } catch (e) {
                        console.error('Error in game loop:', e);
                    } finally {
                        // cleanup: mark finished and disable lobby
                        g.finished = true;
                        mafiaGames.set(gameId, g);
                        saveMafiaGamesToFile(Object.fromEntries(mafiaGames));
                    }
                })();

                collector.stop('started');
                return;
            }
        });

        collector.on('end', async (_, reason) => {
            try {
                const g = mafiaGames.get(gameId);
                if (!g) return;
                if (!g.started) {
                    g.started = false;
                    mafiaGames.set(gameId, g);
                    saveMafiaGamesToFile(Object.fromEntries(mafiaGames));
                    // disable buttons when lobby expires
                    await updateLobby(g);
                    const ch = await client.channels.fetch(g.channelId);
                    if (ch) await ch.send(`⏱️ Mafia lobby expired. Start was not pressed. (Players: ${g.players.length})`);
                }
            } catch (e) { console.error('Collector end error:', e); }
        });

        return;
    }

    if (command === 'mafiaroles') {
        const emb = new EmbedBuilder()
            .setTitle('Mafia Roles')
            .addFields(
                { name: 'Good', value: 'Bee\nBubble\nCactus\nCentipede\nHornet\nJellyfish\nLadybug\nOcean Ladybug\nPlastic\nQueen Ant\nRock\nShell\nShiny Ladybug\nSoldier Ant\nSpider\nSponge\nStarfish\nWorker Ant' },
                { name: 'Evil', value: 'Dandelion\nDark Ladybug\nEvil Centipede\nEvil Desert Centipede\nFire Ant\nLocust\nQueen Fire Ant\nShiny Plastic\nTarantula\nUrchin' },
                { name: 'Independent', value: 'Hexagon\nLeech\nPentagon\nSquare' }
            ).setColor(0x2b2d31);
        return message.reply({ embeds: [emb] });
    }

    if (command === 'mafiarole') {
        const nameArg = args.join(' ').trim();
        if (!nameArg) return message.reply('Usage: `$mafiarole <role name>`');
        // match case-insensitive
        const key = Object.keys(ROLE_DESCRIPTIONS).find(k => k.toLowerCase() === nameArg.toLowerCase());
        if (!key) {
            return message.reply(`Role not found: ${nameArg}`);
        }
        const emb = new EmbedBuilder().setTitle(key).setDescription(ROLE_DESCRIPTIONS[key]).setColor(0x2b2d31);
        return message.reply({ embeds: [emb] });
    }

    if (command === 'mafiainfo') {
        const pages = [
            {
                title: 'Mafia — Rules & Overview',
                content: `
MAFIA is a social deduction minigame with Night/Day phases.

Lobby: Use \`$mafia <amount>\` to create a lobby. Players click Join/Leave. Max 15 players. The game creator can press Start when ready.

Role distribution: Players are assigned to Good, Evil, or Independent teams. Roles have unique abilities (see \`$mafiaroles\` and \`$mafiarole <name>\`).

Private info: After Start, click the channel 'Reveal Role' button to privately view your role via an ephemeral reply — do NOT reveal it.

Phases:
- Pre-night: Certain roles (Dandelion, Locust, Sponge, Urchin) may act before Night.
- Night: Roles with night abilities may act. Use the provided 'Use Night Ability' button and respond to the private prompt.
- Day / Meeting: Discuss and then vote using the meeting buttons. Queen Ant votes count triple during tally.

Resolution & abilities: Abilities are resolved in an ordered way (one-time kills, evil vote kills, electrocutions, protections, reactive effects like Bubble/Cactus/Hornet/Starfish). Some abilities are one-time only.

Win & Payouts: When a faction meets its win condition (e.g., Evil eliminated), the pot is split among surviving winners. Some independents have special win conditions.

Notes: The lobby and many mechanics are labelled 'in progress' — the game works but may be refined.
                `.trim()
            },
            {
                title: 'Mafia — Quick Tutorial',
                content: `
1) Create a lobby: Type \`$mafia 1000\` (example). The bot posts a lobby message.
2) Join: Click 'Join' on the lobby message. Up to 15 players may join.
3) Start: The lobby creator clicks 'Start' once enough players joined. Each player must click 'Reveal Role' to privately see their role.
4) Pre-night: If you have a pre-night ability, click the 'Use Pre-night Ability' button and follow the private prompt.
5) Night: Click 'Use Night Ability' to perform your night action via a private prompt (if your role has one).
6) Day / Vote: Discuss in channel, then click the voting buttons to cast your vote. Skip is available.
7) Repeat: Night and Day alternate until a win condition is reached.

Tips: Keep role info secret. Use ephemeral prompts to select targets. If you see an ability message, assume it came from game activity. Report bugs in dev server.
                `.trim()
            }
        ];

        const getEmbed = (idx) => new EmbedBuilder().setTitle(pages[idx].title).setDescription(pages[idx].content).setColor(0x2b2d31).setFooter({ text: `Page ${idx+1} / ${pages.length} • Requested by ${message.author.username}` });
        const getButtons = (idx) => new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('prev_mafiainfo').setLabel('Previous').setStyle(ButtonStyle.Primary).setDisabled(idx === 0),
            new ButtonBuilder().setCustomId('next_mafiainfo').setLabel('Next').setStyle(ButtonStyle.Primary).setDisabled(idx === pages.length - 1)
        );

        let current = 0;
        try {
            // Clean up any previous commands/help embeds posted by this bot to avoid duplicates
            const recent = await message.channel.messages.fetch({ limit: 50 });
            for (const m of recent.values()) {
                if (m.author && m.author.id === client.user.id) {
                    const emb = m.embeds && m.embeds[0];
                    if (emb && emb.title && emb.title.toLowerCase().includes('pg.')) {
                        await m.delete().catch(() => {});
                    }
                }
            }
        } catch (e) { /* ignore fetch/delete errors */ }

        const sent = await message.channel.send({ embeds: [getEmbed(current)], components: [getButtons(current)] });
        const coll = sent.createMessageComponentCollector({ componentType: ComponentType.Button, time: 120000 });
        coll.on('collect', async i => {
            if (i.user.id !== message.author.id) return i.reply({ content: '❌ You cannot use these buttons.', ephemeral: true });
            if (i.customId === 'prev_mafiainfo') current = Math.max(0, current - 1);
            else if (i.customId === 'next_mafiainfo') current = Math.min(pages.length - 1, current + 1);
            try { await i.update({ embeds: [getEmbed(current)], components: [getButtons(current)] }); } catch (e) { /* ignore */ }
        });

        return;
    }

    if (command === 'spin') {
        const allowedChannel = "1456688136653373576";
        if (message.channel.id !== allowedChannel) return;

        let sacData;
        try {
            sacData = JSON.parse(fs.readFileSync("./sac.json", "utf8"));
        } catch {
            sacData = { spinsLeft: 0, buffs: {}, lastSaccer: "None", amount: 0 };
        }

        const rarityTable = [
            { name: "Apotheotic", emoji: "<:Apotheotic:1456706119572389898>", chance: 0.0001, color: "#ffffff", reward: [100000000, 500000000] },
            { name: "Eternal", emoji: "<:Eternal:1456705991889391708>", chance: 0.0003, color: "#fffffe", reward: [50000000, 100000000] },
            { name: "Galactic", emoji: "<:Galactic:1456703462736662705>", chance: 0.0007, color: "#000033", reward: [25000000, 50000000] },
            { name: "Ethereal", emoji: "<:Ethereal:1456703397628743811>", chance: 0.0015, color: "#aaffff", reward: [10000000, 25000000] },
            { name: "Transcendent", emoji: "<:Transcendent:1456703338648305726>", chance: 0.003, color: "#ff00ff", reward: [5000000, 10000000] },
            { name: "Seraphic", emoji: "<:Seraphic:1456693484970053784>", chance: 0.006, color: "#ffffff", reward: [2500000, 5000000] },
            { name: "Celestial", emoji: "<:Celestial:1456693546961600583>", chance: 0.008, color: "#00ffff", reward: [1000000, 2500000] },
            { name: "Astral", emoji: "<:Astral:1456693649227252013>", chance: 0.009, color: "#0000ff", reward: [750000, 1000000] },
            { name: "Omnipotent", emoji: "<:Omnipotent:1456693716164018451>", chance: 0.01, color: "#ff0000", reward: [500000, 750000] },
            { name: "Supreme", emoji: "<:Supreme:1456691098620526814>", chance: 0.02, color: "#ffaa00", reward: [250000, 500000] },
            { name: "Divine", emoji: "<:Divine:1456691369044086966>", chance: 0.04, color: "#ffff00", reward: [150000, 250000] },
            { name: "Fabled", emoji: "<:Fabled:1456691399121572071>", chance: 0.08, color: "#00ff00", reward: [100000, 150000] },
            { name: "Omega", emoji: "<:Omega:1456691421057908889>", chance: 0.15, color: "#00aaff", reward: [50000, 100000] },
            { name: "Super", emoji: "<:Super:1456691440389460082>", chance: 0.30, color: "#5555ff", reward: [25000, 50000] },
            { name: "Ultra", emoji: "<:Ultra:1456691459368681504>", chance: 0.60, color: "#aa00ff", reward: [15000, 25000] },
            { name: "Mythic", emoji: "<:Mythic:1456691476774912174>", chance: 1.2, color: "#ff55ff", reward: [10000, 15000] },
            { name: "Legendary", emoji: "<:Legendary:1456691501210796235>", chance: 2.5, color: "#ffaa55", reward: [5000, 10000] },
            { name: "Epic", emoji: "<:Epic:1456691523386081531>", chance: 5, color: "#aa00aa", reward: [2500, 5000] },
            { name: "Rare", emoji: "<:Rare:1456691548690579596>", chance: 10, color: "#0000aa", reward: [1000, 2500] },
            { name: "Unusual", emoji: "<:Unusual:1456691568944615578>", chance: 18, color: "#00aa00", reward: [500, 1000] },
            { name: "Common", emoji: "<:Common:1456691592198099085>", chance: 61.07, color: "#aaaaaa", reward: [100, 500] }
        ];

        const mobs = [
            { name: "Sponge", multi: 1 },
            { name: "Sea Urchin", multi: 1 },
            { name: "Hornet", multi: 1 },
            { name: "Cactus", multi: 1 },
            { name: "Soldier Ant", multi: 1 },
            { name: "Scorpion", multi: 1 },
            { name: "Bubble", multi: 1 },
            { name: "Baby Ant", multi: 1 },
            { name: "Fire Queen Ant", multi: 2 },
            { name: "Locust", multi: 1 },
            { name: "Ladybug", multi: 1 },
            { name: "Queen Ant", multi: 1 },
            { name: "Leech", multi: 1 },
            { name: "Square", multi: 10 },
            { name: "Evil Desert Centipede", multi: -2 },
            { name: "Rock", multi: 1 },
            { name: "Spider", multi: 1 },
            { name: "Evil Centipede", multi: -1 },
            { name: "Ant Burrow", multi: 1 },
            { name: "Beetle", multi: 1 },
            { name: "Crab", multi: 1 },
            { name: "Dandelion", multi: 1 },
            { name: "Dandelion Missile", multi: 1 },
            { name: "Desert Centipede", multi: 1 },
            { name: "Desert Moth", multi: 1 },
            { name: "Fire Ant", multi: -1 },
            { name: "Fire Ant Burrow", multi: -1.5 },
            { name: "Fly", multi: 1 },
            { name: "Mantis", multi: 1 },
            { name: "Missile", multi: 1 },
            { name: "Mosquito", multi: 1 },
            { name: "Plastic", multi: 3 },
            { name: "Queen Fire Ant", multi: -2 },
            { name: "Roach", multi: 1 },
            { name: "Sandstorm", multi: 1 },
            { name: "Sewer Moth", multi: 1 },
            { name: "Sewer Spider", multi: 1 },
            { name: "Shell", multi: 1 },
            { name: "Shiny Ladybug", multi: 1 },
            { name: "Starfish", multi: 1 },
            { name: "Worker Ant", multi: 1 }
        ];

        const baseRarityChances = {};
        for (const r of rarityTable) baseRarityChances[r.name] = r.chance;

        const isFrenzy = sacData.spinsLeft > 0;
        if (isFrenzy) {
            for (let r of rarityTable) {
                const boost = Number(sacData.buffs[r.name] || 0);
                const base = Number(baseRarityChances[r.name] || 0);
                r.chance = base + boost;
                if (r.chance > 80) r.chance = 80;
            }
            sacData.spinsLeft--;
            if (sacData.spinsLeft <= 0) {
                sacData.spinsLeft = 0;
                sacData.buffs = {};
            }
            fs.writeFileSync("./sac.json", JSON.stringify(sacData, null, 2));
        }

        function rollRarity() {
            const activeRarities = rarityTable.filter(r => r.chance < 80);
            if (!activeRarities || activeRarities.length === 0) return rarityTable[0];
            const sum = activeRarities.reduce((a, b) => a + b.chance, 0);
            let r = Math.random() * sum;
            for (const rarity of activeRarities) {
                if (r < rarity.chance) return rarity;
                r -= rarity.chance;
            }
            return activeRarities[0];
        }

        const mob = mobs[Math.floor(Math.random() * mobs.length)];
        const selected = rollRarity();
        
        const baseReward = randomInt(selected.reward[0], selected.reward[1]);
        let rewardValue = baseReward;
        
        if (mob.multi !== 1) {
            rewardValue = Math.floor(rewardValue * mob.multi);
        }

        addCreditPreserve(userData, rewardValue);
        saveCredits(data);

        const isPositive = rewardValue >= 0;
        const creditEmoji = isPositive ? "🥳" : "🤡";
        const sign = isPositive ? "+" : "";
        
        let desc = `You got a ${selected.name} ${mob.name}!\n\n`;
        desc += `**Rare Mob Multiplier!**\n`;
        desc += `x${mob.multi}\n`;
        desc += `**${sign}${formatAmount(rewardValue)} SOCIAL CREDIT** ${creditEmoji}\n`;
        desc += `${formatAmount(baseReward)}(${selected.emoji}) x${mob.multi} (${mob.name})`;

        if (isFrenzy) {
            const base = Number(baseRarityChances[selected.name] || 0) || 0;
            const boost = Number(sacData.buffs[selected.name] || 0) || 0;
            const multiplier = base > 0 ? ((base + boost) / base) : 1;
            const threeTimes = multiplier * 3;
            desc += `\n\n**FRENZY**\n(x${threeTimes.toFixed(2)}) from **${sacData.lastSaccer}**'s sacrifice (Sacrificed: ${formatAmount(sacData.amount)})`;
        }

        const celestialRarities = ["Celestial", "Seraphic", "Transcendent", "Ethereal", "Galactic", "Eternal", "Apotheotic"];
        if (celestialRarities.includes(selected.name)) {
            desc += `\n\n@here\nRNG CARRIED`;
        }

        const embed = new EmbedBuilder()
            .setTitle(`${selected.name} ${mob.name}`)
            .setDescription(desc)
            .setColor(selected.color)
            .setFooter({ text: isFrenzy ? `Luck Frenzy active! ${sacData.spinsLeft} spins left.` : "Regular spin" });

        message.channel.send({ embeds: [embed] });
        return;
    }


    if (command === 'commands' || command === 'cmds') {
        const pages = [
            {
                title: "Pg. 1 — General Commands",
                content: `
\`$commands\` / \`$cmds\` - Show this list
\`$profile\` [@user] - View user profile
\`$credits\` / \`$crds\` [@user] - Check Credits balance
\`$level\` / \`$lvl\` [@user] - Check your level and XP
\`$ping\` - Ping the bot
\`$creator\` - Show bot creator
\`$nerdout\` - Nerd out
\`$afk\` <text> - Set yourself AFK (use without text for default)
\`$dabup\` @user - Ask someone to dab up (buttons)
\`$lvlinfo\` - Show leveling system details and rewards
                `.trim()
            },
            {
                title: "Pg. 2 — Economy / Gambling",
                content: `
\`$spin\` - Spin for rewards (Rare/Epic/Apotheotic!)
\`$sacrifice\` <amount> - Sac credits for a Luck Frenzy (global)
\`$market\` [@user] [page] - View items for sale
\`$buy\` <item# or name> [qty] - Buy items from market
\`$sell\` <qty> <title> <price> <desc> - List an item for sale
\`$inventory\` / \`$inv\` - View your items
\`$pocket\` [item#] [qty] - View or save your listings to pocket
\`$resell\` <inv/pocket> <item#> <qty> <price> - List an item from your inventory/pocket
\`$pocketlock\` / \`$unpocketlock\` <item#> - Lock or unlock a listing
\`$delitem\` <item#> - Remove your market listing
\`$clearmarkets\` - Move your listings to pocket
\n\`$mafiainfo\` - Show detailed Mafia rules and a quick tutorial.
\`$mafiaroles\` - List all roles by team.
\`$mafiarole\` <role name> - Show full description of a specific role.
                `.trim()
            },
            {
                title: "Pg. 3 — Moderation Commands",
                content: `
\`$warn\` @user <reason> - Warn a user
\`$warns\` @user - List user warns
\`$clearwarn\` @user <warn#> - Clear specific warn
\`$clearwarns\` @user - Clear all warns
\`$mute\` @user <duration> - Mute user (e.g. 10m, 1h, 1d)
\`$unmute\` @user - Unmute a user
\`$purge\` <amount> - Delete messages
\`$clown\` @user - Roast a user (embed roast; one-time reply on their next message)
                `.trim()
            },
            {
                title: "Pg. 4 — Admin / Special Commands",
                content: `
\`$forcewarn\` @user <reason> - Force warn anyone
\`$forcemute\` @user <duration> - Force mute anyone
\`$unsac\` - Clear current Luck Frenzy
\`$addlevel\` @user <amount> - Give/take levels
\`$setlevel\` @user <level> - Set user level
\`$noxp\` @user - Give No XP role
\`$unnoxp\` @user - Remove No XP role
\`$addcredit\` @user <amount> - Give/take Credits
\`$infcredits\` @user - Set credits to infinite
\`$uninfcredits\` @user - Remove infinite credits
\`$inflvls\` @user - Set levels to infinite
\`$uninflvls\` @user - Remove infinite levels
\`$autoclaimdaily\` @user - Enable auto-claim daily rewards
\`$unautoclaim\` @user - Disable auto-claim daily rewards
\`$forceclearmarkets\` @user - Clear someone's market listings
\`$stfu\` @user <duration> - Mute and roast user
\`$say\` <text> - Make the bot speak (supports commands)
\`$giveblunt\` @user - Give someone a blunt (Owner)
\`$risky-chances\` @user - High stakes admin gamble
\`$welcomemsg\` - Preview the welcome embed in-channel (Admin-only)
\`$afklist\` - List AFK users (admin only)
\`$afkremove\` @user - Remove AFK for a user (admin only)
\`$giverole\` @user <role-id> - Grant a role to a user (Admin only)
\`$removerole\` @user <role-id> - Remove a role from a user (Admin only)
                `.trim()
            },
            {
                title: "Pg. 5 — Bot Features",
                content: `
• **Leveling System** - Earn XP by chatting and level up.
• **Starboard System** - Messages reacted with ⭐ are forwarded to the Starboard channel and special admin pings are sent for certain reactors.
• **Market System** - Buy and sell items using credits.
• **Daily System** - Claim daily rewards in the designated channel.
• **Welcomes & Leaves** - Notifications when members join or leave.
• **Moderation** - Keep the server safe with mute/warn systems.
• **Gambling & Minigames** - High-stakes fun.
                `.trim()
            },
            {
                title: "Pg. 6 — Notes",
                content: `
• Remember most things are \`<item#>\` so make sure you read. \`#=number\`
• Max abbreviation: **Sx** (Sextillion)
• Suffixes: k, m, b, t, qa, qi, sx
• Balances > **10Sx** show as **∞** (Infinity)
• Infinite credits users are set to **100Sx**
• Minigames: answers accept lowercase letters only (use a-z and spaces).
• Riddles: hints are public and limited to **2** per riddle.
                `.trim()
            },
            {
                title: "Pg. 7 — Bot Management",
                content: `
\`$check-roles\` - Check reaction role status
\`$setup-roles-message\` - Setup reaction roles
\`$reactionrole\` <message-id> <emoji> <@role> - Add reaction role
                `.trim()
            },
            {
                title: "Pg. 8 — Minigames",
                content: `
\`$roulette [amount]\` (everyone) - Russian Roulette: Join with buttons, starts in 25s. Each player stakes <amount> (default admin-starter: 1,000,000; member-starter: 10,000); last standing wins the pot.
\`$riddle <difficulty> <genre> [amount]\` (everyone) - Emoji Riddles: Bot posts emoji clues; starter may set a stake as prize (default admin-starter: 1,000,000; member-starter: 10,000).
\`$nguess <min> <max> [amount]\` (everyone) - Number Guess: Start a channel-wide guessing game. Optional stake sets the prize; starter funds the prize (default admin-starter: 1,000,000; member-starter: 10,000).
\`$cbchallange @user [timing] [amount]\` (everyone) - Cowboy Standoff: challenge someone to a duel; optional stake amount per player (default admin-starter: 1,000,000; member-starter: 10,000).
\`$duel @user [amount]\` (everyone) - Duel: Turn-based simultaneous Load/Shoot/Block minigame; both players stake <amount> (default admin-starter: 1,000,000; member-starter: 10,000) and winner takes the pot.
\n
In Progress:
\`$mafia\` - start a game of mafia, it still works but is in progress, its a very complex system so its still under devolpment.
                `.trim()
            },
            {
                title: "Pg. 9 — Dating / Genre",
                content: `
\`$smashorpass [@user]\` (alias: \`$sop\`) - Smash or Pass: If no user, shows a random anime image; vote Smash or Pass. 10s to vote; results percent shown. If @user is provided, this challenges them.

Dating commands (images/GIFs):
\`$hug @user\` · \`$kiss @user\` · \`$cuddle @user\` · \`$snuggle @user\` · \`$holdhands @user\` · \`$pat @user\` · \`$boop @user\` · \`$poke @user\` · \`$lick @user\`

Relationship / proposals (ask commands use Yes/No buttons):
\`$askdate @user\` · \`$askmarry @user\`

Breakups & status:
\`$breakup @user\` · \`$divorce @user\` · \`$relationship\`

Fun / calculators:
\`$ship @user1 @user2\` · \`$lovecalc @user1 @user2\` · \`$comp @user1 @user2\` · \`$soulmate @user\` · \`$crushmeter @user\`
\`$matchmake\` · \`$randomdate\` · \`$lovequote\`
                `.trim()
            },
        ];

        // Allow optional page number: `$commands <page>`
        let currentPage = 0;
        const pageArg = args.find(a => /^\d+$/.test(a));
        if (pageArg) {
            const p = Math.max(0, Math.min(pages.length - 1, parseInt(pageArg, 10) - 1));
            currentPage = isNaN(p) ? 0 : p;
        }

        // Prevent showing Page 9 to users without the PAGE9 role
        const PAGE9_ROLE_ID = '1422694887140364391';
        const PAGE9_INDEX = pages.length - 1; // Page 9 should be the last page in the list
        try {
            const memberRole = message.guild.roles.cache.find(r => r.name.toLowerCase() === 'member');
            const hasMemberRole = memberRole ? message.member.roles.cache.has(memberRole.id) : false;
            if (currentPage === PAGE9_INDEX && !message.member.roles.cache.has(PAGE9_ROLE_ID) && !hasMemberRole && !message.member.roles.cache.has(ADMIN_ROLE_ID)) {
                await message.reply('❌ Page 9 is restricted to users with the special access role.');
                currentPage = 0;
            }
        } catch (e) { /* ignore */ }

        const getEmbed = (pageIdx) => {
            const page = pages[pageIdx];
            return new EmbedBuilder()
                .setTitle(page.title)
                .setDescription(page.content)
                .setColor(0x5865F2)
                .setFooter({ text: `Page ${pageIdx + 1} / ${pages.length} • Requested by ${message.author.username}` });
        };

        const getButtons = (pageIdx) => {
            return new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('prev_cmds')
                    .setLabel('Previous')
                    .setStyle(ButtonStyle.Primary)
                    .setDisabled(pageIdx === 0),
                new ButtonBuilder()
                    .setCustomId('next_cmds')
                    .setLabel('Next')
                    .setStyle(ButtonStyle.Primary)
                    .setDisabled(pageIdx === pages.length - 1)
            );
        };

        const cmdsMessage = await message.channel.send({
            embeds: [getEmbed(currentPage)],
            components: [getButtons(currentPage)]
        });

        const collector = cmdsMessage.createMessageComponentCollector({
            componentType: ComponentType.Button,
            time: 120000
        });

        collector.on('collect', async i => {
            if (i.user.id !== message.author.id) {
                return i.reply({ content: "❌ You cannot use these buttons.", ephemeral: true });
            }

            let nextPage = currentPage;
            if (i.customId === 'prev_cmds') nextPage--;
            else if (i.customId === 'next_cmds') nextPage++;

            // If attempting to open Page 9, ensure the clicking user has the role
                try {
                const PAGE9_ROLE_ID = '1422694887140364391';
                const PAGE9_INDEX = pages.length - 1;
                const member = await message.guild.members.fetch(i.user.id).catch(() => message.guild.members.cache.get(i.user.id));
                const memberRole = message.guild.roles.cache.find(r => r.name.toLowerCase() === 'member');
                const hasMemberRole = memberRole && member ? member.roles.cache.has(memberRole.id) : false;
                if (nextPage === PAGE9_INDEX && member && !member.roles.cache.has(PAGE9_ROLE_ID) && !hasMemberRole && !member.roles.cache.has(ADMIN_ROLE_ID)) {
                    return i.reply({ content: '❌ Page 9 is restricted to users with the special access role.', ephemeral: true });
                }
            } catch (e) { /* ignore */ }

            currentPage = nextPage;
            await i.update({
                embeds: [getEmbed(currentPage)],
                components: [getButtons(currentPage)]
            });
        });

        collector.on('end', () => {
            cmdsMessage.edit({ components: [] }).catch(() => {});
        });
        return;
    }

    if (message.content.startsWith('$say')) {
        const rownerRoles = ['1422695021752352860', '1442675108027174953'];
        const isRowner = message.member.roles.cache.some(role => rownerRoles.includes(role.id));
        
        if (!isRowner) {
            return message.reply("❌ Only owners can use this command.");
        }

        const text = message.content.slice('$say'.length).trim();
        if (!text) return message.reply("Usage: `$say <text>`");

        await message.delete().catch(() => {});
        
        if (text.startsWith('$')) {
            const mockMessage = Object.assign(Object.create(Object.getPrototypeOf(message)), message, {
                content: text,
            });
            client.emit('messageCreate', mockMessage);
        } else {
            await message.channel.send(text);
        }
        return;
    }

    if (command === 'stfu') {
        const rownerRoles = ['1422695021752352860', '1442675108027174953'];
        const isRowner = message.member.roles.cache.some(role => rownerRoles.includes(role.id));
        
        if (!isRowner) {
            return message.reply("❌ Only rowners can use this command.");
        }

        const target = message.mentions.members.first();
        const durationStr = args[1];

        if (!target || !durationStr) {
            return message.reply("Usage: `$stfu @user <duration>` (e.g. 10m, 1h)");
        }

        const duration = ms(durationStr);
        if (!duration) return message.reply("❌ Invalid duration format.");

        try {
            await target.timeout(duration, `STFU command by ${message.author.tag}`);
            message.channel.send(`🤐 ${target.user.username} has been muted for ${durationStr}.`);
            message.channel.send(`${target} LOL stfu bro. Not fucking asking.`);
        } catch (err) {
            console.error(err);
            message.reply("❌ I cannot mute this user. Check my permissions/hierarchy.");
        }
        return;
    }

    if (command === 'giverole') {
        // Admin-only quick role grant: $giverole <user> <role-id>
        try {
            if (!message.member || !message.member.roles.cache.has(ADMIN_ROLE_ID)) {
                return message.reply('❌ You do not have permission to use this command.');
            }

            const targetArg = args[0];
            const roleArg = args[1];
            if (!targetArg || !roleArg) return message.reply('Usage: $giverole <user> <role-id>');

            let target = message.mentions.members.first();
            if (!target) {
                // try fetching by id
                try { target = await message.guild.members.fetch(targetArg).catch(() => null); } catch (e) { target = null; }
            }
            if (!target) return message.reply('❌ Could not find that user in this guild.');

            // normalize role input: allow <@&id>, raw id, or role name
            const roleId = (roleArg || '').replace(/\D/g, '');
            let role = null;
            if (roleId) role = message.guild.roles.cache.get(roleId) || await message.guild.roles.fetch(roleId).catch(() => null);
            // fallback: try to match by name (join remaining args in case role name has spaces)
            if (!role) {
                const possibleName = [roleArg].concat(args.slice(2)).join(' ').trim();
                if (possibleName) {
                    role = message.guild.roles.cache.find(r => r.name.toLowerCase() === possibleName.toLowerCase());
                }
            }
            if (!role) return message.reply(`❌ Role not found. Tried id: ${roleId || '(none)'} and name: ${roleArg}`);

            try {
                await target.roles.add(role.id);
                return message.channel.send(`✅ Added role ${role.name} to <@${target.id}>.`);
            } catch (err) {
                console.error('giverole error:', err);
                return message.reply('❌ Failed to add role — check my permissions and role hierarchy.');
            }
        } catch (e) {
            console.error('giverole handler error', e);
            try { await message.reply('⚠️ An error occurred while processing $giverole.'); } catch (__) {}
        }
        return;
    }

    if (command === 'removerole') {
        // Admin-only quick role removal: $removerole <user> <role-id>
        try {
            if (!message.member || !message.member.roles.cache.has(ADMIN_ROLE_ID)) {
                return message.reply('❌ You do not have permission to use this command.');
            }

            const targetArg = args[0];
            const roleArg = args[1];
            if (!targetArg || !roleArg) return message.reply('Usage: $removerole <user> <role-id>');

            let target = message.mentions.members.first();
            if (!target) {
                try { target = await message.guild.members.fetch(targetArg).catch(() => null); } catch (e) { target = null; }
            }
            if (!target) return message.reply('❌ Could not find that user in this guild.');

            // normalize role input: allow <@&id>, raw id, or role name
            const roleId = (roleArg || '').replace(/\D/g, '');
            let role = null;
            if (roleId) role = message.guild.roles.cache.get(roleId) || await message.guild.roles.fetch(roleId).catch(() => null);
            if (!role) {
                const possibleName = [roleArg].concat(args.slice(2)).join(' ').trim();
                if (possibleName) role = message.guild.roles.cache.find(r => r.name.toLowerCase() === possibleName.toLowerCase());
            }
            if (!role) return message.reply(`❌ Role not found. Tried id: ${roleId || '(none)'} and name: ${roleArg}`);

            try {
                await target.roles.remove(role.id);
                return message.channel.send(`✅ Removed role ${role.name} from <@${target.id}>.`);
            } catch (err) {
                console.error('removerole error:', err);
                return message.reply('❌ Failed to remove role — check my permissions and role hierarchy.');
            }
        } catch (e) {
            console.error('removerole handler error', e);
            try { await message.reply('⚠️ An error occurred while processing $removerole.'); } catch (__) {}
        }
        return;
    }

    if (command === 'clown') {
        try {
            const target = message.mentions.members.first();
            if (!target) return message.reply('Usage: `$clown @user`');

            console.log(`[clown] invoked by ${message.author.id} targeting ${target.id}`);

            const roast = pickClownJoke();

            // Try several strategies to get an embeddable GIF URL from Tenor
            const tenorUrl = 'https://tenor.com/view/johnny-laugh-four-gif-7446278225827837893';
            let imageUrl = null;
            try {
                // 1) Try Tenor oEmbed JSON (often includes thumbnail or resource URL)
                const oembedUrl = `https://tenor.com/oembed?url=${encodeURIComponent(tenorUrl)}`;
                const oe = await fetch(oembedUrl).then(r => r.ok ? r.json().catch(() => null) : null).catch(() => null);
                if (oe) {
                    imageUrl = oe.thumbnail_url || oe.url || null;
                }
            } catch (e) {
                console.error('Tenor oEmbed fetch failed:', e);
            }

            const emb = new EmbedBuilder()
                .setTitle('Clowned!')
                .setDescription(`${roast}\n\n<@${target.id}>`)
                .setColor(0xFF66CC);

            if (!imageUrl) {
                try {
                    // 2) Try the Tenor download redirect — accept the resolved URL even if it lacks a file extension
                    const dl = await fetch(`${tenorUrl}/download`, { redirect: 'follow' }).catch(() => null);
                    if (dl && dl.url) imageUrl = dl.url;
                } catch (e) {
                    console.error('Tenor download redirect failed:', e);
                }
            }

            if (!imageUrl) {
                try {
                    // 3) Scrape media.tenor.com links from the page HTML as a last resort
                    const page = await fetch(tenorUrl).then(r => r.ok ? r.text().catch(() => null) : null).catch(() => null);
                    if (page) {
                        const m = page.match(/https?:\/\/media\.tenor\.com\/[^\"'\s]+\.(?:gif|mp4)/i);
                        if (m && m[0]) imageUrl = m[0].replace(/\\/g, '');
                    }
                } catch (e) {
                    console.error('Tenor page scrape failed:', e);
                }
            }

            // Send only the roast embed (no image/link)
            try {
                await message.channel.send({ embeds: [emb] });
            } catch (e) {
                console.error('Error sending clown embed:', e);
            }
            // Mark user so their next message triggers a clown reply
            clownedUsers.add(target.id);
        } catch (err) {
            console.error('Clown command error:', err);
            try { await message.reply('⚠️ Clown command failed — check bot logs.'); } catch (e) {}
        }
        return;
    }

    if (command === 'giveblunt') {
        const rownerRoles = ['1422695021752352860', '1442675108027174953'];
        const isRowner = message.member.roles.cache.some(role => rownerRoles.includes(role.id));
        
        if (!isRowner) {
            return message.reply("❌ Only rowners can use this command.");
        }

        const target = message.mentions.members.first();
        if (!target) {
            return message.reply("Usage: `$giveblunt @user` ");
        }

        message.channel.send(`${target} here bro 🚬<:blunt:1441572011775230002>, ik you need it, thank me later.`);
        return;
    }

    // $giveicb: give an ice cold beer (uses custom emoji id 1460833423110176931)
    if (command === 'giveicb') {
        const rownerRoles = ['1422695021752352860', '1442675108027174953'];
        const isRowner = message.member.roles.cache.some(role => rownerRoles.includes(role.id));
        if (!isRowner) return message.reply("❌ Only rowners can use this command.");

        const target = message.mentions.members.first();
        if (!target) return message.reply('Usage: $giveicb @user');

        const emoji = '<:ice_cold_beer:1460833423110176931>';
        try {
            await message.channel.send(`${target} here gng ${emoji} , you look fed up, have a sip, its on the house.`);
        } catch (e) { console.error('giveicb send error', e); }
        return;
    }

    // $giveshotglass: small comforting shot glass message
    if (command === 'giveshotglass') {
        const rownerRoles = ['1422695021752352860', '1442675108027174953'];
        const isRowner = message.member.roles.cache.some(role => rownerRoles.includes(role.id));
        if (!isRowner) return message.reply("❌ Only rowners can use this command.");

        const target = message.mentions.members.first();
        if (!target) return message.reply('Usage: $giveshotglass @user');

        try {
            await message.channel.send(`${target} here bro, cure your pain homie 💔.`);
        } catch (e) { console.error('giveshotglass send error', e); }
        return;
    }

    // $cheers: send a cheers request that the target can accept/decline (10s)
    if (command === 'cheers') {
        const target = message.mentions.members.first();
        if (!target) return message.reply('Usage: $cheers @user');
        if (target.id === message.author.id) return message.reply("You can't cheers yourself.");

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`cheers_accept_${message.id}_${target.id}`).setLabel('Accept').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`cheers_decline_${message.id}_${target.id}`).setLabel('Decline').setStyle(ButtonStyle.Danger)
        );

        const CHEERS_AUTHOR_ID = message.author.id;
        const CHEERS_TARGET_ID = target.id;
        const prompt = await message.channel.send({ content: `<@${CHEERS_TARGET_ID}>, <@${CHEERS_AUTHOR_ID}> offers a beer <:ice_cold_beer:1460833423110176931>. Do you accept?`, components: [row] });
        const collector = prompt.createMessageComponentCollector({ componentType: ComponentType.Button, time: 10000 });

        // dedupe: avoid double-processing the same prompt
        if (processedPrompts.has(prompt.id)) {
            console.log('[cheers] prompt already processed', prompt.id);
            return;
        }
        processedPrompts.add(prompt.id);

        const IMAGE1_NAME = 'ezgif.com-optimize.gif';
        const IMAGE1_PATH = 'C:/Users/Hayden/Downloads/ezgif.com-optimize.gif';
        const FALLBACK_IMAGE_NAME = 'IMG_2442_1767385227830.jpeg';
        const FALLBACK_IMAGE_PATH = './attached_assets/IMG_2442_1767385227830.jpeg';

        let resolved = false;

        collector.on('collect', async i => {
            try {
                if (i.user.id !== target.id) return i.reply({ content: 'Only the invited user can respond.', ephemeral: true });
                if (i.customId && i.customId.includes(prompt.id) && processedPrompts.has(prompt.id + '_done')) {
                    return i.reply({ content: 'This prompt was already handled.', ephemeral: true });
                }
                resolved = true;
                try { await i.update({ components: [] }); } catch (e) {}

                if (i.customId && i.customId.startsWith('cheers_accept')) {
                    try {
                        const emb = new EmbedBuilder().setTitle('Cheers!').setDescription('Cheers!').setColor(0xFFDD66);
                        // diagnostic: check file existence
                        const primaryExists = fs.existsSync(IMAGE1_PATH);
                        const fallbackExists = fs.existsSync(FALLBACK_IMAGE_PATH);
                        console.log('[cheers] image exists primary?', primaryExists, 'fallback?', fallbackExists);
                        // Prefer the local cheers image first (attached_assets/cheers_1.jpeg),
                        // then fall back to any attachment included with the $cheers command,
                        // then to the fallback image file, then to text only.
                        const cmdAttachment = message.attachments && message.attachments.first();
                        if (primaryExists) {
                            try {
                                const buf = fs.readFileSync(IMAGE1_PATH);
                                emb.setImage(`attachment://${IMAGE1_NAME}`);
                                console.log('[cheers] debug sending primary', { authorId: CHEERS_AUTHOR_ID, targetId: CHEERS_TARGET_ID, content: `<@${CHEERS_AUTHOR_ID}> and <@${CHEERS_TARGET_ID}> Cheers!` });
                                await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> and <@${CHEERS_TARGET_ID}> Cheers!`, embeds: [emb], files: [new AttachmentBuilder(buf, { name: IMAGE1_NAME })] });
                                console.log('[cheers] sent primary image (single message) for prompt', prompt.id);
                            } catch (e) {
                                console.error('cheers send primary buffer error', e);
                                try {
                                    console.log('[cheers] debug sending primary path fallback', { authorId: CHEERS_AUTHOR_ID, targetId: CHEERS_TARGET_ID, content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                    await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!`, files: [new AttachmentBuilder(IMAGE1_PATH)] });
                                    console.log('[cheers] sent primary image (path fallback) for prompt', prompt.id);
                                } catch (e2) {
                                    console.error('cheers send primary path fallback error', e2);
                                    console.log('[cheers] debug sending primary text fallback', { authorId: CHEERS_AUTHOR_ID, targetId: CHEERS_TARGET_ID, content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                    await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                    console.log('[cheers] sent no-image text for prompt (primary fallback failed)', prompt.id);
                                }
                            }
                        } else if (cmdAttachment) {
                            try {
                                emb.setImage(cmdAttachment.url);
                                console.log('[cheers] debug sending command attachment', { authorId: CHEERS_AUTHOR_ID, targetId: CHEERS_TARGET_ID, content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!`, embeds: [emb] });
                                console.log('[cheers] used command attachment for prompt', prompt.id);
                            } catch (e) {
                                console.error('cheers send command attachment error', e);
                            }
                        } else if (fallbackExists) {
                            try {
                                const buf = fs.readFileSync(IMAGE1_PATH);
                                emb.setImage(`attachment://${IMAGE1_NAME}`);
                                console.log('[cheers] debug sending fallback->primary', { authorId: CHEERS_AUTHOR_ID, targetId: CHEERS_TARGET_ID, content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!`, embeds: [emb], files: [new AttachmentBuilder(buf, { name: IMAGE1_NAME })] });
                                console.log('[cheers] sent primary image (single message) for prompt', prompt.id);
                            } catch (e) {
                                console.error('cheers send primary buffer error', e);
                                try {
                                    await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!`, files: [new AttachmentBuilder(IMAGE1_PATH)] });
                                    console.log('[cheers] sent primary image (path fallback) for prompt', prompt.id);
                                } catch (e2) {
                                    console.error('cheers send primary path fallback error', e2);
                                    await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                    console.log('[cheers] sent no-image text for prompt (primary fallback failed)', prompt.id);
                                }
                            }
                        } else if (fallbackExists) {
                            try {
                                const buf2 = fs.readFileSync(FALLBACK_IMAGE_PATH);
                                emb.setImage(`attachment://${FALLBACK_IMAGE_NAME}`);
                                console.log('[cheers] debug sending fallback', { authorId: CHEERS_AUTHOR_ID, targetId: CHEERS_TARGET_ID, content: `<@${CHEERS_AUTHOR_ID}> and <@${CHEERS_TARGET_ID}> Cheers!` });
                                await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> and <@${CHEERS_TARGET_ID}> Cheers!`, embeds: [emb], files: [new AttachmentBuilder(buf2, { name: FALLBACK_IMAGE_NAME })] });
                                console.log('[cheers] sent fallback image (single message) for prompt', prompt.id);
                            } catch (e) {
                                console.error('cheers send fallback buffer error', e);
                                try {
                                    console.log('[cheers] debug sending fallback path', { authorId: CHEERS_AUTHOR_ID, targetId: CHEERS_TARGET_ID, content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                    await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!`, files: [new AttachmentBuilder(FALLBACK_IMAGE_PATH)] });
                                    console.log('[cheers] sent fallback image (path fallback) for prompt', prompt.id);
                                } catch (e2) {
                                    console.error('cheers send fallback path fallback error', e2);
                                    console.log('[cheers] debug sending fallback text', { authorId: CHEERS_AUTHOR_ID, targetId: CHEERS_TARGET_ID, content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                    await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                                    console.log('[cheers] sent no-image text for prompt (fallback failed)', prompt.id);
                                }
                            }
                        } else {
                            // no image available — still send text
                            await message.channel.send({ content: `<@${CHEERS_AUTHOR_ID}> <@${CHEERS_TARGET_ID}> Cheers!` });
                            console.log('[cheers] sent no-image text for prompt', prompt.id);
                        }
                    } catch (e) { console.error('cheers accept send error', e); }
                } else {
                    try { await message.channel.send(`<@${target.id}> declined the cheers.`); } catch (e) { console.error('cheers decline error', e); }
                }
                processedPrompts.add(prompt.id + '_done');
                collector.stop();
            } catch (e) { console.error('cheers collect error', e); }
        });

        collector.on('end', async (_, reason) => {
            try {
                try { await prompt.edit({ components: [] }); } catch (e) {}
                if (!resolved) {
                    await message.channel.send('⏲️ Cheers timed out.');
                }
            } catch (e) { console.error('cheers end handler error', e); }
        });
        return;
    }

    // $groupcheers: post a join prompt (who's joining? 🍻) with a Join button; after 10s ping all joiners
    if (command === 'groupcheers') {
        const joinEmoji = '🍻';
        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`groupcheers_join_${message.id}`).setLabel('Join').setStyle(ButtonStyle.Success)
        );

        const prompt = await message.channel.send({ content: `who's joining? ${joinEmoji}`, components: [row] });
        const joiners = new Set();

        if (processedPrompts.has(prompt.id)) {
            console.log('[groupcheers] prompt already processed', prompt.id);
            return;
        }
        processedPrompts.add(prompt.id);

        const collector = prompt.createMessageComponentCollector({ componentType: ComponentType.Button, time: 10000 });

        collector.on('collect', async i => {
            try {
                if (i.customId !== `groupcheers_join_${message.id}`) return;
                // dedupe clicks from same user implicitly via set
                try { await i.reply({ content: 'You joined the cheers!', ephemeral: true }); } catch (e) { }
                joiners.add(i.user.id);
            } catch (e) { console.error('groupcheers collect error', e); }
        });

        collector.on('end', async () => {
            try {
                try { await prompt.edit({ components: [] }); } catch (e) {}
                if (joiners.size === 0) {
                    await message.channel.send('No one joined the group cheers.');
                    return;
                }

                const mentions = Array.from(joiners).map(id => `<@${id}>`).join(' ');
                const IMAGE2_NAME = 'ezgif.com-optimize.gif';
                const IMAGE2_PATH = 'C:/Users/Hayden/Downloads/ezgif.com-optimize.gif';
                const FALLBACK_IMAGE_NAME = 'IMG_2442_1767385227830.jpeg';
                const FALLBACK_IMAGE_PATH = './attached_assets/IMG_2442_1767385227830.jpeg';

                const emb = new EmbedBuilder().setTitle('Cheers!').setColor(0xFFAA33);
                const primaryExists = fs.existsSync(IMAGE2_PATH);
                const fallbackExists = fs.existsSync(FALLBACK_IMAGE_PATH);
                console.log('[groupcheers] primaryExists?', primaryExists, 'fallback?', fallbackExists, 'joinersCount', joiners.size);

                if (primaryExists) {
                    emb.setImage(`attachment://${IMAGE2_NAME}`);
                    const buf = fs.readFileSync(IMAGE2_PATH);
                    await message.channel.send({ content: `${mentions}`, embeds: [emb], files: [new AttachmentBuilder(buf, { name: IMAGE2_NAME })] });
                    console.log('[groupcheers] sent primary image for prompt', prompt.id);
                } else if (fallbackExists) {
                    emb.setImage(`attachment://${FALLBACK_IMAGE_NAME}`);
                    const buf2 = fs.readFileSync(FALLBACK_IMAGE_PATH);
                    await message.channel.send({ content: `${mentions}`, embeds: [emb], files: [new AttachmentBuilder(buf2, { name: FALLBACK_IMAGE_NAME })] });
                    console.log('[groupcheers] sent fallback image for prompt', prompt.id);
                } else {
                    await message.channel.send(`${mentions}`);
                    console.log('[groupcheers] sent no-image text for prompt', prompt.id);
                }
                processedPrompts.add(prompt.id + '_done');
            } catch (e) { console.error('groupcheers end error', e); }
        });

        return;
    }

    if (command === 'nerdout') {
        const count = Math.floor(Math.random() * 7) + 1;
        const text = "67! <:67nerd:1454381859902459936> 💔";
        for (let i = 0; i < count; i++) {
            message.channel.send(text);
        }
        return;
    }

    // Leveling System
    if (userData.infLevels) {
        userData.level = Infinity;
        userData.xp = 0;
    }

    if (userData.level !== Infinity) {
        if (typeof userData.xp !== 'number') userData.xp = 0;
        if (typeof userData.level !== 'number') userData.level = 1;
        
        // Skip XP gain for members with the No-XP role
        try {
            if (message.member && NO_XP_ROLE_ID && message.member.roles.cache.has(NO_XP_ROLE_ID)) {
                // do not grant XP
            } else {
                userData.xp += XP_PER_MESSAGE;
            }
        } catch (e) {
            // fallback: grant XP if role check fails
            userData.xp += XP_PER_MESSAGE;
        }
        const xpNeeded = getXPForNextLevel(userData.level);
        
        if (userData.xp >= xpNeeded) {
            userData.xp -= xpNeeded;
            userData.level += 1;

            // compute total XP (sum of 100 * k for k=1..level-1) + current xp
            const level = userData.level;
            const totalXp = Math.floor(100 * ((level - 1) * level / 2) + (userData.xp || 0));
            const xpToNext = Math.max(0, getXPForNextLevel(level) - (userData.xp || 0));

            // send a level-up embed (and ping the user) to the dedicated channel
            try {
                const levelCh = await client.channels.fetch('1447033631821267059').catch(() => null);
                if (levelCh) {
                    const emb = new EmbedBuilder()
                        .setTitle('✨ Level up!')
                        .setDescription(`Well done, ${message.author.username}, you have reached level ${level}!`)
                        .setColor(0xFFD700)
                        .addFields({ name: '\u200b', value: `\n**You now have the Server Level ${level} Role!**` });

                    // Rewards for every 15 levels
                    if (level % 15 === 0) {
                        const milestoneMap = {
                            15: { reward: 1500000, roles: ['1460796882983850188'] },
                            30: { reward: 5000000, roles: ['1460797095651840071'] },
                            45: { reward: 15000000, roles: ['1460797145249747044','1460782249116045434'] },
                            60: { reward: 50000000, roles: ['1460797207849599271'] },
                            75: { reward: 150000000, roles: ['1460797274903810279'] },
                            90: { reward: 500000000, roles: ['1460797344026067117'] },
                            105:{ reward: 1500000000, roles: ['1460797414842564638'] },
                            120:{ reward: 5000000000, roles: ['1460797528827101267','1422695125355724890'] }
                        };
                        const milestone = milestoneMap[level];
                        if (milestone) {
                            const reward = milestone.reward || 0;
                            if (reward > 0) {
                                const before = Number(userData.balance || 0);
                                addCreditPreserve(userData, reward);
                                saveCredits(data);
                                const after = Number(userData.balance || 0);
                                emb.addFields({ name: 'Rewards', value: `${formatFullNumber(before)} -> ${formatFullNumber(after)}` });
                            }

                            // assign roles by ID
                            try {
                                const member = await message.guild.members.fetch(message.author.id).catch(() => null);
                                if (member && Array.isArray(milestone.roles)) {
                                    const assignedNames = [];
                                    for (const rid of milestone.roles) {
                                        try {
                                            const r = message.guild.roles.cache.get(rid) || await message.guild.roles.fetch(rid).catch(() => null);
                                            if (r) {
                                                await member.roles.add(r.id).catch(() => null);
                                                assignedNames.push(r.name);
                                            }
                                        } catch (e) { console.error('Error assigning milestone role', rid, e); }
                                    }
                                    if (assignedNames.length > 0) emb.addFields({ name: 'Roles Awarded', value: assignedNames.join(', ') });
                                }
                            } catch (e) { console.error('Error assigning milestone roles:', e); }
                        }
                    }

                    // add stats footer
                    emb.addFields({ name: '-- Stats --', value: `Total XP: ${formatFullNumber(totalXp)}\nXP to Next Level: ${formatFullNumber(xpToNext)}` });
                    emb.setFooter({ text: `${message.author.username} | ${message.author.id}` });
                    await levelCh.send({ content: `<@${message.author.id}>`, embeds: [emb] }).catch(() => null);
                }
            } catch (err) {
                console.error('Error sending level up embed:', err);
            }

            saveCredits(data);
        } else {
            saveCredits(data);
        }
    } else {
        saveCredits(data);
    }
    
    // ------------------- MARKET COMMANDS (PUBLIC) -------------------

    if (command === 'credits' || command === 'crds') {
        const target = message.mentions.users.first() || message.author;
        const targetUser = getUserData(data, target.id);
        message.reply(`💰 <@${target.id}> has **${targetUser.infCredits ? '∞' : formatAmount(targetUser.balance)}**`);
        return;
    }

    // Level info command
    if (command === 'lvlinfo') {
        try {
            const pageEmbeds = [];
            const e1 = new EmbedBuilder()
                .setTitle('Leveling System — Info')
                .setDescription('Each message grants 15 XP. Levels increase based on an XP curve where level N requires N*100 XP. Every 5 levels a public level-up embed is posted. Every 15 levels players receive a credits reward and milestone role. Admins can use $setlevel and $addlevel to modify levels. $inflvls grants infinite levels and awards all milestone rewards/roles.')
                .setColor(0x00AAFF)
                .addFields(
                    { name: 'No-XP Role', value: `<@&${NO_XP_ROLE_ID}> (users with this role do not gain XP)`, inline: false },
                    { name: 'Inf-Level Role', value: `<@&${INF_LEVEL_ROLE_ID}> (assigned when a user is given infinite levels)`, inline: false }
                );
            pageEmbeds.push(e1);

            // page 2: rewards list
            const milestones = [15,30,45,60,75,90,105,120];
            const lines = [];
            const rewardMap = {
                15: { amt: 1500000, roles: ['1460796882983850188'] },
                30: { amt: 5000000, roles: ['1460797095651840071'] },
                45: { amt: 15000000, roles: ['1460797145249747044','1460782249116045434'] },
                60: { amt: 50000000, roles: ['1460797207849599271'] },
                75: { amt: 150000000, roles: ['1460797274903810279'] },
                90: { amt: 500000000, roles: ['1460797344026067117'] },
                105:{ amt: 1500000000, roles: ['1460797414842564638'] },
                120:{ amt: 5000000000, roles: ['1460797528827101267','1422695125355724890'] }
            };
            for (const lvl of milestones) {
                const entry = rewardMap[lvl];
                const roleList = entry.roles.map(rid => `<@&${rid}>`).join(' + ');
                lines.push(`level ${lvl} - ${formatFullNumber(entry.amt)} credits • Roles: ${roleList}`);
            }
            const e2 = new EmbedBuilder().setTitle('Leveling Rewards').setDescription(lines.join('\n')).setColor(0x00CC66);
            pageEmbeds.push(e2);

            // send paged embeds with buttons
            const getButtons = (page) => new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('lvlinfo_prev').setLabel('Previous').setStyle(ButtonStyle.Primary).setDisabled(page===0),
                new ButtonBuilder().setCustomId('lvlinfo_next').setLabel('Next').setStyle(ButtonStyle.Primary).setDisabled(page===pageEmbeds.length-1)
            );

            const sent = await message.channel.send({ embeds: [pageEmbeds[0]], components: [getButtons(0)] });
            const collector = sent.createMessageComponentCollector({ componentType: ComponentType.Button, time: 60000 });
            let current = 0;
            collector.on('collect', async i => {
                try {
                    if (i.user.id !== message.author.id) return i.reply({ content: 'Only the requester can control this.', ephemeral: true });
                    if (i.customId === 'lvlinfo_prev') current = Math.max(0, current-1);
                    if (i.customId === 'lvlinfo_next') current = Math.min(pageEmbeds.length-1, current+1);
                    await i.update({ embeds: [pageEmbeds[current]], components: [getButtons(current)] });
                } catch (e) { console.error('lvlinfo collect error', e); }
            });
            collector.on('end', () => { try { sent.edit({ components: [] }); } catch (e) {} });
        } catch (e) { console.error('lvlinfo error', e); try { message.reply('Error showing level info.'); } catch (__) {} }
        return;
    }

    if (command === 'level' || command === 'lvl') {
        const target = message.mentions.users.first() || message.author;
        const targetUser = getUserData(data, target.id);
        if (targetUser.infLevels) {
            message.reply(`⭐ <@${target.id}> is Level **∞** (Infinite Levels)`);
            return;
        }
        const xpNeeded = getXPForNextLevel(targetUser.level);
        message.reply(`⭐ <@${target.id}> is Level **${targetUser.level}** (${targetUser.xp}/${xpNeeded} XP)`);
        return;
    }

    if (command === 'market') {
        const args = message.content.slice('$market'.length).trim().split(/ +/);
        const targetUser = message.mentions.users.first();
        
        let allListings = [];
        if (targetUser) {
            if (data[targetUser.id] && data[targetUser.id].marketListings) {
                allListings = data[targetUser.id].marketListings.map(item => ({ ...item, ownerId: targetUser.id }));
            }
        } else {
            for (const uid in data) {
                if (data[uid].marketListings) {
                    allListings.push(...data[uid].marketListings.map((item) => ({ ...item, ownerId: uid })));
                }
            }
        }

        if (allListings.length === 0) {
            message.reply(targetUser ? `${targetUser.username}'s market is empty.` : "The market is empty.");
            return;
        }

        const perPage = 6;
        const totalPages = Math.ceil(allListings.length / perPage);
        const pageArg = args.find(arg => !arg.startsWith('<@') && !isNaN(parseInt(arg)));
        let currentPage = Math.max(1, Math.min(parseInt(pageArg) || 1, totalPages));

        const getEmbed = (pageIdx) => {
            const start = (pageIdx - 1) * perPage;
            const chunk = allListings.slice(start, start + perPage);
            const fields = chunk.map((item, idx) => {
                const ix = start + idx + 1;
                return { name: `[${ix}] ${item.title} — ${formatAmount(item.price)} (x${item.quantity})`, value: `${item.description || ''}\nSeller: <@${item.ownerId}>`, inline: false };
            });
            return new EmbedBuilder()
                .setTitle(targetUser ? `${targetUser.username}'s Market` : 'Market Listings')
                .setDescription(`Page ${pageIdx} / ${totalPages}`)
                .setColor(0x5865F2)
                .addFields(fields);
        };

        const getButtons = (page) => {
            return new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId('prev_page')
                    .setLabel('Previous')
                    .setStyle(ButtonStyle.Primary)
                    .setDisabled(page === 1),
                new ButtonBuilder()
                    .setCustomId('next_page')
                    .setLabel('Next')
                    .setStyle(ButtonStyle.Primary)
                    .setDisabled(page === totalPages)
            );
        };

        const marketMessage = await message.channel.send({
            embeds: [getEmbed(currentPage)],
            components: [getButtons(currentPage)]
        });

        const collector = marketMessage.createMessageComponentCollector({
            componentType: ComponentType.Button,
            time: 60000
        });

        collector.on('collect', async i => {
            if (i.user.id !== message.author.id) {
                return i.reply({ content: "❌ You cannot use these buttons.", ephemeral: true });
            }

            if (i.customId === 'prev_page') currentPage--;
            else if (i.customId === 'next_page') currentPage++;

            await i.update({
                embeds: [getEmbed(currentPage)],
                components: [getButtons(currentPage)]
            });
        });

        collector.on('end', () => {
            marketMessage.edit({ components: [] }).catch(() => {});
        });
        return;
    }

    if (command === 'buy') {
        const args = message.content.slice('$buy'.length).trim().split(/ +/);
        if (args.length < 1) return message.reply("Usage: `$buy <item# or name> [qty]`");

        let allListings = [];
        for (const uid in data) {
            if (data[uid].marketListings) {
                data[uid].marketListings.forEach((item, index) => {
                    allListings.push({ ...item, ownerId: uid, originalIndex: index });
                });
            }
        }

        let item, qty;
        if (!isNaN(parseInt(args[0]))) {
            const index = parseInt(args[0]) - 1;
            if (index < 0 || index >= allListings.length) return message.reply("❌ Invalid item number.");
            item = allListings[index];
            qty = args[1] ? parseAbbreviatedNumber(args[1]) : 1;
        } else {
            const name = args[0].toLowerCase();
            item = allListings.find(i => i.title.toLowerCase() === name);
            if (!item) return message.reply("❌ Item not found on market.");
            qty = args[1] ? parseAbbreviatedNumber(args[1]) : 1;
        }

        if (isNaN(qty) || qty <= 0) return message.reply("❌ Invalid quantity.");
        if (qty > item.quantity) return message.reply(`❌ Only ${item.quantity} available.`);

        const totalCost = item.price * qty;
        if (userData.balance < totalCost && !userData.infCredits) return message.reply("❌ Insufficient Credits.");

        if (!userData.infCredits) userData.balance -= totalCost;
        const sellerData = getUserData(data, item.ownerId);
        if (!sellerData.infCredits) sellerData.balance += totalCost;

        if (!userData.inventory) userData.inventory = [];
        let invItem = userData.inventory.find(i => i.title === item.title);
        if (invItem) invItem.quantity += qty;
        else userData.inventory.push({ title: item.title, quantity: qty, description: item.description });

        const sellerListing = sellerData.marketListings[item.originalIndex];
        sellerListing.quantity -= qty;
        if (sellerListing.quantity <= 0) sellerData.marketListings.splice(item.originalIndex, 1);

        saveCredits(data);
        message.reply(`🛒 You bought **${item.title} (x${qty})** for ${formatAmount(totalCost)}!`);
        return;
    }

    if (command === 'inventory' || command === 'inv') {
        if (!userData.inventory || userData.inventory.length === 0) return message.reply("Your inventory is empty.");
        const invList = userData.inventory.map((item, i) => `**${i + 1}.** ${item.title} (x${item.quantity})`).join("\n");
        message.reply({
            embeds: [new EmbedBuilder().setTitle("🎒 Inventory").setDescription(invList).setColor(0x00AE86)]
        });
        return;
    }

    if (command === 'sell') {
        const args = message.content.slice('$sell'.length).trim().split(/ +/);
        if (args.length < 4) return message.reply("Usage: `$sell <qty> <title> <price> <description>`");

        const qty = parseAbbreviatedNumber(args[0]);
        const title = args[1];
        const price = parseAbbreviatedNumber(args[2]);
        const description = args.slice(3).join(" ");

        if (isNaN(qty) || qty <= 0 || isNaN(price) || price < 0) return message.reply("❌ Invalid quantity or price.");

        if (!userData.marketListings) userData.marketListings = [];
        userData.marketListings.push({ title, quantity: qty, price, description, seller: message.author.username });
        saveCredits(data);
        message.reply(`✅ Listed **${title} (x${qty})** for ${formatAmount(price)}!`);
        return;
    }

    if (command === 'delitem') {
        const args = message.content.slice('$delitem'.length).trim().split(/ +/);
        const index = parseInt(args[0]) - 1;
        if (isNaN(index) || index < 0 || index >= (userData.marketListings?.length || 0)) return message.reply("❌ Invalid item number.");

        const item = userData.marketListings[index];
        if (!userData.pocket) userData.pocket = [];
        let pocketItem = userData.pocket.find(i => i.title === item.title);
        if (pocketItem) pocketItem.quantity += item.quantity;
        else userData.pocket.push({ title: item.title, quantity: item.quantity, description: item.description });

        userData.marketListings.splice(index, 1);
        saveCredits(data);
        message.reply(`🗑️ Removed **${item.title}** from market and moved it to your **$pocket**!`);
        return;
    }

    if (command === 'pocketlock') {
        const args = message.content.slice('$pocketlock'.length).trim().split(/ +/);
        const index = parseInt(args[0]) - 1;

        if (isNaN(index) || index < 0 || index >= userData.marketListings.length) {
            message.reply("❌ Invalid item number. Use `$market` to see your listing numbers.");
            return;
        }

        userData.marketListings[index].locked = true;
        saveCredits(data);
        message.reply(`🔒 Locked **${userData.marketListings[index].title}**! It cannot be pocketed until unlocked.`);
        return;
    }

    if (command === 'pocket') {
        const args = message.content.slice('$pocket'.length).trim().split(/ +/);
        
        if (args.length >= 1 && !isNaN(parseInt(args[0]))) {
            const itemNumber = parseInt(args[0]);
            let qty = args[1] ? parseAbbreviatedNumber(args[1]) : null;

            let allListings = [];
            for (const uid in data) {
                if (data[uid].marketListings) {
                    data[uid].marketListings.forEach((item, index) => {
                        allListings.push({ ...item, ownerId: uid, originalIndex: index });
                    });
                }
            }

            const idx = itemNumber - 1;
            if (idx < 0 || idx >= allListings.length) return message.reply(`❌ Invalid item number: ${itemNumber}`);

            const item = allListings[idx];
            if (item.ownerId !== message.author.id) return message.reply("❌ You can only pocket items that you are selling!");
            if (item.locked) return message.reply("❌ This item is **$pocketlock-ed**! Use `$unpocketlock <item#>` to unlock it.");

            if (qty === null) qty = item.quantity;
            if (isNaN(qty) || qty <= 0) return message.reply("❌ Invalid quantity.");
            if (qty > item.quantity) qty = item.quantity;

            if (!userData.pocket) userData.pocket = [];
            let existingPocketItem = userData.pocket.find(i => i.title === item.title);
            if (existingPocketItem) existingPocketItem.quantity += qty;
            else userData.pocket.push({ title: item.title, quantity: qty, description: item.description });

            const sellerListing = data[item.ownerId].marketListings[item.originalIndex];
            sellerListing.quantity -= qty;
            if (sellerListing.quantity <= 0) data[item.ownerId].marketListings.splice(item.originalIndex, 1);

            saveCredits(data);
            return message.reply(`📦 Pocketed **${item.title} (x${qty})** from your market listing.`);
        }

        if (!userData.pocket || userData.pocket.length === 0) return message.reply("Your pocket is empty.");

        const embed = new EmbedBuilder()
            .setTitle("📁 Pocketed Items")
            .setDescription(userData.pocket.map((item, i) => `**${i + 1}.** ${item.title} (x${item.quantity})\n${item.description || 'No description'}`).join("\n\n"))
            .setColor(0xFFA500)
            .setFooter({ text: `Requested by ${message.author.username}` });

        message.channel.send({ embeds: [embed] });
        return;
    }

    if (command === 'resell') {
        const args = message.content.slice('$resell'.length).trim().split(/ +/);
        if (args.length < 4) return message.reply("Usage: `$resell <inv/pocket> <item#> <qty> <price> [description]`");

        const type = args[0].toLowerCase();
        const itemIdx = parseInt(args[1]) - 1;
        const qty = parseAbbreviatedNumber(args[2]);
        const price = parseAbbreviatedNumber(args[3]);
        const desc = args.slice(4).join(" ");

        if (type !== 'inv' && type !== 'pocket') return message.reply("❌ Specify `inv` or `pocket`.");
        let source = type === 'inv' ? userData.inventory : userData.pocket;
        if (!source || itemIdx < 0 || itemIdx >= source.length) return message.reply("❌ Invalid item number.");

        const item = source[itemIdx];
        if (isNaN(qty) || qty <= 0 || qty > item.quantity || isNaN(price) || price < 0) return message.reply("❌ Invalid inputs.");

        userData.marketListings.push({ title: item.title, price, description: desc || item.description, quantity: qty, seller: message.author.username });
        item.quantity -= qty;
        if (item.quantity <= 0) source.splice(itemIdx, 1);

        saveCredits(data);
        message.reply(`✅ Resold **${item.title} (x${qty})** for ${formatAmount(price)}!`);
        return;
    }

    if (command === 'use') {
        const args = message.content.slice('$use'.length).trim().split(/ +/);
        const index = parseInt(args[0]) - 1;
        if (isNaN(index) || index < 0 || index >= (userData.inventory?.length || 0)) return message.reply("❌ Invalid item number");

        const item = userData.inventory[index];
        item.quantity -= 1;
        if (item.quantity <= 0) userData.inventory.splice(index, 1);
        saveCredits(data);
        message.reply(`✨ You used **${item.title}**`);
        return;
    }

    if (command === 'roulette') {
        const played = new Set();
        const muted = new Set();
        const stakesPaid = new Map(); // userId -> stake amount (was paid)
        const MINIGAME_ACCESS_ROLE_ID = '1422694887140364391';

        const getParticipantsText = () => {
            if (played.size === 0) return 'No players yet.';
            return Array.from(played).map(id => `<@${id}>`).join('\n');
        };

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('roulette_play').setLabel('Play').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('roulette_leave').setLabel('Leave').setStyle(ButtonStyle.Danger)
        );

        // parse optional stake amount: $roulette <amount>
        const starterIsAdmin = message.member.roles.cache.has(ADMIN_ROLE_ID);
        const stakeArg = args[0];
        let stakePerPlayer = parseAbbreviatedNumber(stakeArg);
        if (isNaN(stakePerPlayer) || stakePerPlayer <= 0) stakePerPlayer = starterIsAdmin ? 1000000 : 10000;

        const embed = new EmbedBuilder()
            .setTitle('Russian Roulette')
            .setDescription(`Click a button to join the game. Starts in 25 seconds!\n\nPlayers (Stake: ${formatAmount(stakePerPlayer)} each):\n` + getParticipantsText())
            .setColor(0xFF0000)
            .setFooter({ text: `Starts in 25s • Requested by ${message.author.username}` });

        // Permission: minigame access role or admin can start
        if (!message.member.roles.cache.has(MINIGAME_ACCESS_ROLE_ID) && !message.member.roles.cache.has(ADMIN_ROLE_ID)) {
            return message.reply("❌ You don't have permission to start this minigame.");
        }

        const msg = await message.channel.send({ embeds: [embed], components: [row] });

        const collector = msg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 25000 });

        collector.on('collect', async i => {
            try {
                if (i.customId === 'roulette_play') {
                    if (i.user.bot) return i.reply({ content: "Bots can't play.", ephemeral: true });
                    // check balance and deduct stake
                    try {
                        const credits = loadCredits();
                        const pData = getUserData(credits, i.user.id);
                        const isAdminP = message.guild && message.guild.members.cache.get(i.user.id) && message.guild.members.cache.get(i.user.id).roles.cache.has(ADMIN_ROLE_ID);
                        if (!isAdminP && (pData.balance ?? 0) < stakePerPlayer) return i.reply({ content: "❌ You don't have enough credits to join this game.", ephemeral: true });
                        // deduct stake
                        addCreditPreserve(pData, -stakePerPlayer);
                        saveCredits(credits);
                        played.add(i.user.id);
                        stakesPaid.set(i.user.id, stakePerPlayer);
                        await i.update({ embeds: [embed.setDescription(`Click a button to join the game. Starts in 25 seconds!\n\nPlayers (Stake: ${formatAmount(stakePerPlayer)} each):\n` + getParticipantsText())] });
                    } catch (e) { console.error('Roulette stake error:', e); try { await i.reply({ content: 'An error occurred joining the game.', ephemeral: true }); } catch (__) {} }
                } else if (i.customId === 'roulette_leave') {
                    // refund stake if they had paid
                    if (played.has(i.user.id) && stakesPaid.has(i.user.id)) {
                        try {
                            const credits = loadCredits();
                            const pData = getUserData(credits, i.user.id);
                            addCreditPreserve(pData, Number(stakesPaid.get(i.user.id) || 0));
                            saveCredits(credits);
                        } catch (e) { console.error('Roulette refund error:', e); }
                    }
                    played.delete(i.user.id);
                    stakesPaid.delete(i.user.id);
                    await i.update({ embeds: [embed.setDescription(`Click a button to join the game. Starts in 25 seconds!\n\nPlayers (Stake: ${formatAmount(stakePerPlayer)} each):\n` + getParticipantsText())] });
                }
            } catch (err) {
                console.error('Roulette collect handler error:', err);
                try { await i.reply({ content: 'An error occurred handling your button click.', ephemeral: true }); } catch (e) { }
            }
        });

        collector.on('end', async () => {
            try {
                // Disable buttons
                try { await msg.edit({ components: [] }); } catch (e) { }

                const participants = Array.from(played);
                if (participants.length < 2) {
                    // refund any stakes that were paid
                    try {
                        const credits = loadCredits();
                        for (const pid of participants) {
                            const amt = Number(stakesPaid.get(pid) || 0);
                            if (amt > 0) {
                                const pdat = getUserData(credits, pid);
                                addCreditPreserve(pdat, amt);
                            }
                        }
                        saveCredits(credits);
                    } catch (e) { console.error('Error refunding roulette stakes:', e); }
                    return message.channel.send('Not enough players to start Russian Roulette. Stakes refunded.');
                }

                // Helper functions
                const sleep = (ms) => new Promise(r => setTimeout(r, ms));
                const shuffle = (arr) => arr.sort(() => Math.random() - 0.5);

                // total pot is sum of stakesPaid
                let reward = 0;
                try { for (const id of participants) reward += Number(stakesPaid.get(id) || 0); } catch (e) { reward = 0; }

                let currentChamber = 6;
                let order = shuffle(participants.slice());
                let idx = 0;

                const gameMuted = [];

                while (order.length > 1) {
                    const userId = order[idx % order.length];
                    const mention = `<@${userId}>`;

                    await message.channel.send(`${mention}'s turn...`);
                    await sleep(2000);

                    const chance = 1 / currentChamber;
                    if (Math.random() < chance) {
                        // shot
                        await message.channel.send(`${mention} has died!`);
                        // mute until game end
                        try {
                            const guild = message.guild;
                            const member = await guild.members.fetch(userId).catch(() => null);
                            if (member) {
                                await member.timeout(24 * 60 * 60 * 1000).catch(() => null);
                                muted.add(userId);
                                gameMuted.push(userId);
                            }
                        } catch (e) { console.error('Error muting player:', e); }

                        // remove from order
                        const removedIdx = order.indexOf(userId);
                        if (removedIdx !== -1) {
                            order.splice(removedIdx, 1);
                            if (removedIdx <= idx && idx > 0) idx--;
                        }

                        // reset chamber
                        currentChamber = 6;
                        await sleep(2000);
                        continue;
                    } else {
                        await message.channel.send(`${mention} lived!`);
                        currentChamber = Math.max(1, currentChamber - 1);
                        idx++;
                        await sleep(2000);
                    }
                }

                // Winner
                const winnerId = order[0];
                const winnerMention = `<@${winnerId}>`;

                // Award reward credits (based on who started the game)
                try {
                    const data = loadCredits();
                    const userData = getUserData(data, winnerId);
                    const before = userData.balance ?? 0;
                    addCreditPreserve(userData, reward);
                    const after = userData.balance ?? 0;
                    saveCredits(data);
                    await message.channel.send(`${winnerMention} has won the game! ${formatAmount(before)} -> ${formatAmount(after)}`);
                } catch (e) {
                    console.error('Error awarding winner:', e);
                    await message.channel.send(`${winnerMention} has won the game! (reward could not be applied)`);
                }

                // Unmute everyone we muted
                for (const uid of gameMuted) {
                    try {
                        const member = await message.guild.members.fetch(uid).catch(() => null);
                        if (member) await member.timeout(null).catch(() => null);
                    } catch (e) { console.error('Error unmuting player:', e); }
                }
            } catch (err) {
                console.error('Roulette end handler error:', err);
                try { await message.channel.send('An error occurred running the roulette.'); } catch (e) { }
            }
        });

        return;
    }

    if (command === 'riddle') {
        const MINIGAME_ACCESS_ROLE_ID = '1422694887140364391';
        // permission to start: must have minigame access role or admin role
        if (!message.member.roles.cache.has(MINIGAME_ACCESS_ROLE_ID) && !message.member.roles.cache.has(ADMIN_ROLE_ID)) {
            return message.reply("❌ You don't have permission to start this minigame.");
        }
        // prevent multiple riddles globally
        if (activeRiddle) return message.reply('❌ A riddle is already active. Wait until it finishes.');

        // parse args: $riddle <difficulty> <genre> <amount?>
        const difficultyArg = args[0] ? args[0].toLowerCase() : 'any';
        const genreArg = args[1] ? args[1].toLowerCase() : 'any';
        const stakeArg = args[2];

        const chosen = pickRiddle(difficultyArg, genreArg);
        const starterIsAdmin = message.member.roles.cache.has(ADMIN_ROLE_ID);
        let reward = parseAbbreviatedNumber(stakeArg);
        if (isNaN(reward) || reward <= 0) reward = starterIsAdmin ? 1000000 : 10000;

        // Deduct stake from starter (the starter funds the riddle prize)
        try {
            const credits = loadCredits();
            const sData = getUserData(credits, message.author.id);
            if (!starterIsAdmin && (sData.balance ?? 0) < reward) return message.reply('❌ You do not have enough credits to set that reward.');
            addCreditPreserve(sData, -reward);
            saveCredits(credits);
        } catch (e) { console.error('Error deducting riddle stake:', e); }

        // set active riddle globally
        activeRiddle = {
            channelId: message.channel.id,
            id: chosen.id,
            answer: chosen.answer,
            normalized: chosen.answer.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim(),
            hints: Array.from(chosen.hints || []),
            reward,
            starterId: message.author.id,
            explanation: chosen.explanation
        };

        const embed = new EmbedBuilder()
            .setTitle('Emoji Riddle')
            .setDescription(`${chosen.emojis}\n\nGuess the word/phrase in chat! You have 60 seconds.`)
            .setFooter({ text: `Reward: ${formatAmount(reward)} • Started by ${message.author.username}` })
            .setColor(0x00AE86);

        await message.channel.send({ embeds: [embed] });

        const filter = m => !m.author.bot;
        const collector = message.channel.createMessageCollector({ filter, time: 60000 });
        let winner = null;

        collector.on('collect', async m => {
            const guess = m.content.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
            if (!activeRiddle) return; // safety: ensure active
            if (guess === activeRiddle.normalized) {
                winner = m.author;
                collector.stop('won');
            }
        });

        collector.on('end', async (collected, reason) => {
            const stored = activeRiddle;
            activeRiddle = null;

            if (!stored) return; // nothing to do

            if (reason === 'won' && winner) {
                try {
                    const data = loadCredits();
                    const userData = getUserData(data, winner.id);
                    const before = userData.balance ?? 0;
                    addCreditPreserve(userData, stored.reward);
                    const after = userData.balance ?? 0;
                    saveCredits(data);
                    await message.channel.send(`<@${winner.id}> guessed correctly! Answer: **${stored.answer}** — ${stored.explanation}\n<@${winner.id}> has won the game! ${formatAmount(before)} -> ${formatAmount(after)}`);
                } catch (e) {
                    console.error('Error awarding riddle winner:', e);
                    await message.channel.send(`<@${winner.id}> guessed correctly! Answer: **${stored.answer}** — ${stored.explanation}\nWinner could not be awarded reward.`);
                }
            } else {
                await message.channel.send(`Time's up! Answer: **${stored.answer}** — ${stored.explanation}`);
            }
        });

        return;
    }

    if (command === 'nguess') {
        const MINIGAME_ACCESS_ROLE_ID = '1422694887140364391';
        if (!message.member.roles.cache.has(MINIGAME_ACCESS_ROLE_ID) && !message.member.roles.cache.has(ADMIN_ROLE_ID)) {
            return message.reply("❌ You don't have permission to start this minigame.");
        }

        // args: $nguess <min> <max>
        const minArg = parseInt(args[0]);
        const maxArg = parseInt(args[1]);
        if (isNaN(minArg) || isNaN(maxArg)) return message.reply('Usage: `$nguess <min> <max>` (both integers)');
        const min = Math.min(minArg, maxArg);
        const max = Math.max(minArg, maxArg);
        if (min === max) return message.reply('❌ Min and max must be different.');
        if (max - min > 1000000) return message.reply('❌ Range too large. Use a smaller range.');

        if (activeNumberGames.has(message.channel.id)) return message.reply('❌ A Number Guess game is already running in this channel.');

        const target = randomInt(min, max);
        const starterIsAdmin = message.member.roles.cache.has(ADMIN_ROLE_ID);
        // Optional stake: $nguess <min> <max> [amount]
        const stakeArg = args[2];
        let reward = parseAbbreviatedNumber(stakeArg);
        if (isNaN(reward) || reward <= 0) reward = starterIsAdmin ? 1000000 : 10000;

        // Deduct stake from starter (starter funds the prize)
        try {
            const credits = loadCredits();
            const sData = getUserData(credits, message.author.id);
            if (!starterIsAdmin && (sData.balance ?? 0) < reward) return message.reply('❌ You do not have enough credits to set that reward.');
            addCreditPreserve(sData, -reward);
            saveCredits(credits);
        } catch (e) {
            console.error('Error deducting nguess stake:', e);
        }

        const game = {
            channelId: message.channel.id,
            min,
            max,
            target,
            reward,
            starterId: message.author.id,
            perPlayerLastDiff: {},
            startedAt: Date.now()
        };

        activeNumberGames.set(message.channel.id, game);

        const embed = new EmbedBuilder()
            .setTitle('Number Guess')
            .setDescription(`Guess the number between **${min}** and **${max}**. Submit guesses in chat. First correct guess wins!`)
            .setFooter({ text: `Reward: ${formatAmount(reward)} • Started by ${message.author.username}` })
            .setColor(0x0099FF);

        await message.channel.send({ embeds: [embed] });

        const filter = m => !m.author.bot && /^-?\d+$/.test(m.content.trim());
        const collector = message.channel.createMessageCollector({ filter, time: 120000 });

        collector.on('collect', async m => {
            const guess = parseInt(m.content.trim());
            if (isNaN(guess)) return;
            if (guess < game.min || guess > game.max) {
                return m.reply(`❗ Your guess must be between ${game.min} and ${game.max}.`);
            }

            const diff = Math.abs(game.target - guess);
            const range = Math.max(1, game.max - game.min);
            const pct = (diff / range) * 100;

            // Hot/Warm/Cold
            let heat = 'Cold';
            if (pct <= 5) heat = 'Hot';
            else if (pct <= 15) heat = 'Warm';

            // Higher / Lower
            let direction = '';
            if (guess < game.target) direction = 'Higher';
            else if (guess > game.target) direction = 'Lower';

            // Relative ranking (Warmer/Colder)
            const lastDiff = game.perPlayerLastDiff[m.author.id];
            let relative = '';
            if (lastDiff !== undefined) {
                if (diff < lastDiff) relative = ' — Warmer';
                else if (diff > lastDiff) relative = ' — Colder';
                else relative = ' — Same as last guess';
            }

            game.perPlayerLastDiff[m.author.id] = diff;

            // Respond
            if (diff === 0) {
                // winner
                collector.stop('won');
                try {
                    const data = loadCredits();
                    const userData = getUserData(data, m.author.id);
                    const before = userData.balance ?? 0;
                    addCreditPreserve(userData, game.reward);
                    const after = userData.balance ?? 0;
                    saveCredits(data);
                    await message.channel.send(`<@${m.author.id}> guessed **${guess}** and won! ${formatAmount(before)} -> ${formatAmount(after)} — Answer was **${game.target}**`);
                } catch (e) {
                    console.error('Error awarding nguess winner:', e);
                    await message.channel.send(`<@${m.author.id}> guessed **${guess}** and won! Answer was **${game.target}** (reward failed).`);
                }
                return;
            }

            // Non-winning feedback: only 'Warmer' or 'Colder' compared to player's previous guess
            let reply;
            if (lastDiff === undefined) {
                reply = `<@${m.author.id}> — Recorded`;
            } else {
                // relative already computed as ' — Warmer' or ' — Colder' or ' — Same as last guess'
                // trim leading space and dash
                reply = `<@${m.author.id}> — ${relative.replace(/^\s*—\s*/,'')}`;
            }
            m.reply(reply).catch(() => {});
        });

        collector.on('end', async (collected, reason) => {
            activeNumberGames.delete(message.channel.id);
            if (reason !== 'won') {
                await message.channel.send(`Time's up! No one guessed the number. The answer was **${game.target}**.`);
            }
        });

        return;
    }

    if (command === 'cbchallange') {
        // Usage: $cbchallange @user [timing] [amount]
        const target = message.mentions.members.first();
        if (!target) return message.reply('Usage: `$cbchallange @user [timing] [amount]`');
        if (target.id === message.author.id) return message.reply("You can't challenge yourself.");

        const timingMode = args[1] && args[1].toLowerCase() === 'timing';
        const starterIsAdmin = message.member.roles.cache.has(ADMIN_ROLE_ID);

        // determine stake: if timing mode is used, amount might be args[2], otherwise args[1]
        const stakeCandidate = timingMode ? args[2] : args[1];
        let stakePerPlayer = parseAbbreviatedNumber(stakeCandidate);
        if (isNaN(stakePerPlayer) || stakePerPlayer <= 0) stakePerPlayer = starterIsAdmin ? 1000000 : 10000;

        // ensure starter has enough credits
        const creditsCheck = loadCredits();
        const starterDataCheck = getUserData(creditsCheck, message.author.id);
        if (!starterIsAdmin && (starterDataCheck.balance ?? 0) < stakePerPlayer) return message.reply("❌ You don't have enough credits to stake that amount.");

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('cb_accept').setLabel('Accept').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('cb_refuse').setLabel('Refuse').setStyle(ButtonStyle.Danger)
        );

        const challengeMsg = await message.channel.send({ content: `<@${message.author.id}> has challenged <@${target.id}> to a cowboy standoff!`, components: [row] });

        const acceptCollector = challengeMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 30000 });

        let accepted = false;
        acceptCollector.on('collect', async i => {
            if (i.user.id !== target.id) return i.reply({ content: 'Only the challenged user can respond.', ephemeral: true });
            if (i.customId === 'cb_refuse') {
                accepted = false;
                await i.update({ content: `<@${target.id}> refused the challenge.`, components: [] });
                acceptCollector.stop('refused');
                return;
            }
            if (i.customId === 'cb_accept') {
                // ensure target has enough credits
                const credits = loadCredits();
                const targetDataCheck = getUserData(credits, target.id);
                const targetIsAdmin = (target.roles && target.roles.cache.has && target.roles.cache.has(ADMIN_ROLE_ID));
                if (!targetIsAdmin && (targetDataCheck.balance ?? 0) < stakePerPlayer) {
                    await i.update({ content: `<@${target.id}> does not have enough credits to accept this challenge.`, components: [] });
                    accepted = false;
                    acceptCollector.stop('refused');
                    return;
                }

                // Deduct stakes from both players
                try {
                    const credits2 = loadCredits();
                    const aData = getUserData(credits2, message.author.id);
                    const bData = getUserData(credits2, target.id);
                    addCreditPreserve(aData, -stakePerPlayer);
                    addCreditPreserve(bData, -stakePerPlayer);
                    saveCredits(credits2);
                } catch (e) { console.error('Error deducting cbchallange stakes:', e); }

                // set pot
                var reward = stakePerPlayer * 2;

                accepted = true;
                await i.update({ content: `<@${target.id}> accepted the challenge! Preparing standoff... (Stake: ${formatAmount(stakePerPlayer)} each)`, components: [] });
                acceptCollector.stop('accepted');
                return;
            }
        });

        acceptCollector.on('end', async (_, reason) => {
            if (!accepted) return; // nothing to do

            // Start the standoff between message.author and target
            const playerA = message.member;
            const playerB = target;

            // create standoff message with Shoot/Hold buttons
            const fightRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('cb_shoot').setLabel('Shoot').setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setCustomId('cb_hold').setLabel('Hold').setStyle(ButtonStyle.Secondary)
            );

            const standoffMsg = await message.channel.send({ content: `Standoff: <@${playerA.id}> vs <@${playerB.id}> — make your choice${timingMode ? ' (timing mode)' : ''}!`, components: [fightRow] });

            const choices = {};
            const early = {};
            let drawOpened = !timingMode; // if not timing, choices open immediately

            // countdown if timingMode
            if (timingMode) {
                await message.channel.send('🌞 High noon approaches...');
                await sleep(1000);
                await message.channel.send('3...');
                await sleep(1000);
                await message.channel.send('2...');
                await sleep(1000);
                await message.channel.send('1...');
                await sleep(1000);
                await message.channel.send('DRAW!');
                drawOpened = true;
            }

            const filter = inter => {
                if (inter.user.bot) return false;
                return inter.user.id === playerA.id || inter.user.id === playerB.id;
            };

            const collector = standoffMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 20000, filter });

            collector.on('collect', async i => {
                if (i.user.id !== playerA.id && i.user.id !== playerB.id) return i.reply({ content: 'You are not part of this standoff.', ephemeral: true });

                const who = i.user.id;
                const choice = i.customId === 'cb_shoot' ? 'shoot' : 'hold';

                // timing rules: if timingMode and drawing not opened yet
                if (timingMode && !drawOpened && choice === 'shoot') {
                    // jumped the gun => instant loss for who
                    early[who] = true;
                    await i.update({ content: `<@${who}> jumped the gun!`, components: [] });
                    collector.stop('early');
                    return;
                }

                // record choice if not already made
                if (!choices[who]) {
                    choices[who] = choice;
                    await i.reply({ content: `You chose ${choice}.`, ephemeral: true });
                } else {
                    await i.reply({ content: `You already chose ${choices[who]}.`, ephemeral: true });
                }

                // if both chose, finish
                if (choices[playerA.id] && choices[playerB.id]) {
                    collector.stop('both');
                }
            });

            collector.on('end', async (_, reason) => {
                // determine outcome
                // handle early jump winners
                const storedChoices = { a: choices[playerA.id], b: choices[playerB.id] };

                if (reason === 'early') {
                    // whoever jumped lost; other wins
                    const jumper = Object.keys(early)[0];
                    const winnerId = jumper === playerA.id ? playerB.id : playerA.id;
                    await message.channel.send(`💥 ${jumper === playerA.id ? `<@${playerA.id}>` : `<@${playerB.id}>`} jumped the gun! <@${winnerId}> wins the standoff!`);
                    // award
                    try {
                        const data = loadCredits();
                        const userData = getUserData(data, winnerId);
                        const before = userData.balance ?? 0;
                        addCreditPreserve(userData, reward);
                        const after = userData.balance ?? 0;
                        saveCredits(data);
                        await message.channel.send(`<@${winnerId}> awarded ${formatAmount(reward)} (${formatAmount(before)} -> ${formatAmount(after)})`);
                    } catch (e) {
                        console.error('Error awarding cbchallange winner (early):', e);
                    }
                    return;
                }

                // If someone didn't choose, treat as hold
                if (!storedChoices.a) storedChoices.a = 'hold';
                if (!storedChoices.b) storedChoices.b = 'hold';

                const aChoice = storedChoices.a;
                const bChoice = storedChoices.b;

                // Resolution table for the standoff
                let winnerId = null;
                if (aChoice === 'shoot' && bChoice === 'hold') winnerId = playerA.id;
                else if (aChoice === 'hold' && bChoice === 'shoot') winnerId = playerB.id;
                else {
                    // both shoot or both hold -> coin flip
                    winnerId = Math.random() < 0.5 ? playerA.id : playerB.id;
                }

                // Narration
                await message.channel.send(`🤠 Standoff result: <@${playerA.id}> chose **${aChoice}**, <@${playerB.id}> chose **${bChoice}**.`);
                if (aChoice === bChoice) {
                    await message.channel.send(`🎲 Both chose **${aChoice}** — coin flip winner: <@${winnerId}>!`);
                } else {
                    await message.channel.send(`🎲 And the winner is <@${winnerId}>!`);
                }

                try {
                    const data = loadCredits();
                    const userData = getUserData(data, winnerId);
                    const before = userData.balance ?? 0;
                    addCreditPreserve(userData, reward);
                    const after = userData.balance ?? 0;
                    saveCredits(data);
                    await message.channel.send(`<@${winnerId}> awarded ${formatAmount(reward)} (${formatAmount(before)} -> ${formatAmount(after)})`);
                } catch (e) {
                    console.error('Error awarding cbchallange winner:', e);
                }
            });
        });

        return;
    }

    if (['smashorpass','sop'].includes(command)) {
        // $smashorpass [@user]
        let mentioned = message.mentions.users.first();
        const duration = 10 * 1000; // 10 seconds

        let imageUrl = null;
        if (!mentioned) {
            try {
                const res = await fetch('https://api.waifu.pics/sfw/waifu');
                const j = await res.json().catch(() => null);
                if (j && j.url) imageUrl = j.url;
                for (let attempt = 0; attempt < 6 && sopRecentImages.includes(imageUrl); attempt++) {
                    try {
                        const r2 = await fetch('https://api.waifu.pics/sfw/waifu');
                        const j2 = await r2.json().catch(() => null);
                        if (j2 && j2.url) imageUrl = j2.url;
                    } catch (e) {}
                }
            } catch (e) {
                // ignore
            }
            if (imageUrl) {
                sopRecentImages.push(imageUrl);
                if (sopRecentImages.length > 50) sopRecentImages.shift();
            }
        }

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('sop_smash').setLabel('Smash').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('sop_pass').setLabel('Pass').setStyle(ButtonStyle.Danger)
        );

        let sentMsg;
        if (!mentioned) {
            const embed = new EmbedBuilder().setTitle('Smash or Pass').setDescription('Vote Smash or Pass!').setColor(0xFF69B4);
            if (imageUrl) embed.setImage(imageUrl);
            sentMsg = await message.channel.send({ embeds: [embed], components: [row] });
        } else {
            sentMsg = await message.channel.send({ content: `🤔 smash or pass <@${mentioned.id}>?`, components: [row] });
        }

        const votes = new Map(); // userId -> 'smash'|'pass'

        const collector = sentMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: duration });

        collector.on('collect', async i => {
            if (i.user.bot) return i.reply({ content: "Bots can't vote.", ephemeral: true });
            const choice = i.customId === 'sop_smash' ? 'smash' : 'pass';
            votes.set(i.user.id, choice);
            try {
                await i.reply({ content: `You voted: ${choice}`, ephemeral: true });
            } catch (e) { }
        });

        collector.on('end', async () => {
            // disable buttons
            try { await sentMsg.edit({ components: [] }); } catch (e) {}

            const total = votes.size;
            const smashCount = Array.from(votes.values()).filter(v => v === 'smash').length;
            const passCount = Array.from(votes.values()).filter(v => v === 'pass').length;

            const smashPct = total === 0 ? 0 : Math.round((smashCount / total) * 100);
            const passPct = total === 0 ? 0 : Math.round((passCount / total) * 100);

            const resultText = `Results — Smash: **${smashCount}** (${smashPct}%) • Pass: **${passCount}** (${passPct}%) • Total votes: **${total}**`;
            await message.channel.send(resultText);
        });

        return;
    }

    // Helper to fetch images from waifu.pics (fallbacks handled)
    async function fetchActionImage(action) {
        try {
            const res = await fetch(`https://api.waifu.pics/sfw/${action}`);
            const j = await res.json();
            return j.url;
        } catch (e) {
            return null;
        }
    }

    // femb command support removed

    // Simple social action commands that send an image/GIF when mentioning a user
    const socialActions = ['hug','kiss','cuddle','snuggle','holdhands','pat','boop','poke','lick'];
    if (socialActions.includes(command)) {
        const target = message.mentions.users.first();
        if (!target) return message.reply(`Usage: \`$${command} @user\``);

        // Map some actions to waifu.pics endpoints where names differ
        const map = { snuggle: 'cuddle', holdhands: 'waifu', lick: 'waifu' };
        const endpoint = map[command] || command;
        const image = await fetchActionImage(endpoint).catch(() => null);

        const embed = new EmbedBuilder()
            .setTitle(`${message.author.username} ${command}s ${target.username}`)
            .setColor(0xFFB6C1)
            .setDescription(`${message.author} ${command}s ${target}`);
        if (image) embed.setImage(image);

        return message.channel.send({ embeds: [embed] });
    }

    // Ask commands: send Yes/No buttons and only allow the mentioned user to respond
    if (command === 'askdate' || command === 'askmarry') {
        const target = message.mentions.members.first();
        if (!target) return message.reply(`Usage: \`$${command} @user\``);
        if (target.id === message.author.id) return message.reply("You can't ask yourself.");

        const label = command === 'askdate' ? 'go on a date' : 'marry you';
        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('ask_yes').setLabel('Yes').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('ask_no').setLabel('No').setStyle(ButtonStyle.Danger)
        );

        const prompt = await message.channel.send({ content: `<@${target.id}>, <@${message.author.id}> asks you to ${label}. Do you accept?`, components: [row] });

        const collector = prompt.createMessageComponentCollector({ componentType: ComponentType.Button, time: 60000 });
        let resolved = false;

        collector.on('collect', async i => {
            if (i.user.id !== target.id) return i.reply({ content: 'Only the invited user can respond.', ephemeral: true });
            resolved = true;
            try { await i.update({ components: [] }); } catch (e) {}

            const data2 = loadCredits();
            const a = getUserData(data2, message.author.id);
            const b = getUserData(data2, target.id);

            if (i.customId === 'ask_yes') {
                // enforce single-relationship: neither party may already be partnered (unless to each other)
                if (a.partner && a.partner !== target.id) {
                    message.channel.send(`<@${message.author.id}> is already in a relationship with <@${a.partner}> and cannot start another.`);
                } else if (b.partner && b.partner !== message.author.id) {
                    message.channel.send(`<@${target.id}> is already in a relationship with <@${b.partner}> and cannot accept.`);
                } else {
                    // mark relationship
                    a.partner = target.id;
                    b.partner = message.author.id;
                    if (command === 'askmarry') {
                        a.married = true;
                        b.married = true;
                        message.channel.send(`💍 Congratulations! <@${message.author.id}> and <@${target.id}> are now married!`);
                    } else {
                        message.channel.send(`💖 <@${target.id}> accepted the date with <@${message.author.id}>!`);
                    }
                    saveCredits(data2);
                }
            } else {
                message.channel.send(`😢 <@${target.id}> declined.`);
            }
            collector.stop();
        });

        collector.on('end', (_, reason) => {
            if (!resolved) {
                try { prompt.edit({ components: [] }); } catch (e) {}
                message.channel.send('⏲️ The invitation timed out.');
            }
        });

        return;
    }

    // Relationship management
    if (command === 'breakup' || command === 'divorce') {
        const mention = message.mentions.users.first();
        const data2 = loadCredits();
        const a = getUserData(data2, message.author.id);

        let target = mention;
        // allow $divorce with no mention: use your current partner
        if (!mention && command === 'divorce') {
            if (!a.partner) return message.reply("You're not in a relationship.");
            target = await client.users.fetch(a.partner).catch(() => null);
            if (!target) {
                // partner missing, clear relationship
                a.partner = null;
                a.married = false;
                saveCredits(data2);
                return message.reply('Your partner could not be found; relationship cleared.');
            }
        }

        if (!target) return message.reply(`Usage: \`$${command} @user\``);

        const b = getUserData(data2, target.id);

        if (a.partner !== target.id) return message.reply("You're not in a relationship with that user.");

        if (command === 'divorce') {
            // confirmation prompt
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('divorce_yes').setLabel('Yes').setStyle(ButtonStyle.Danger),
                new ButtonBuilder().setCustomId('divorce_no').setLabel('No').setStyle(ButtonStyle.Secondary)
            );
            const prompt = await message.channel.send({ content: `Are you sure you want to divorce <@${target.id}>?`, components: [row] });
            const collector = prompt.createMessageComponentCollector({ componentType: ComponentType.Button, time: 30000 });
            let resolved = false;
            collector.on('collect', async i => {
                if (i.user.id !== message.author.id) return i.reply({ content: 'Only the requester can respond.', ephemeral: true });
                resolved = true;
                try { await i.update({ components: [] }); } catch (e) {}
                if (i.customId === 'divorce_yes') {
                    a.partner = null;
                    b.partner = null;
                    a.married = false;
                    b.married = false;
                    saveCredits(data2);
                    message.channel.send(`<@${message.author.id}> and <@${target.id}> have divorced, sadly....`);
                } else {
                    message.channel.send('Divorce cancelled.');
                }
                collector.stop();
            });
            collector.on('end', (_, reason) => {
                if (!resolved) {
                    try { prompt.edit({ components: [] }); } catch (e) {}
                    message.channel.send('⏲️ Confirmation timed out.');
                }
            });
            return;
        } else {
            // immediate breakup
            a.partner = null;
            b.partner = null;
            if (command === 'divorce') { a.married = false; b.married = false; }
            saveCredits(data2);
            return message.channel.send(`💔 Relationship with <@${target.id}> has been ended.`);
        }
    }

    if (command === 'relationship') {
        const target = message.mentions.users.first() || message.author;
        const d = getUserData(data, target.id);
        if (!d.partner) return message.reply(`${target.username} is single.`);
        const partner = await client.users.fetch(d.partner).catch(() => null);
        const married = d.married ? ' (married)' : '';
        return message.reply(`${target.username} is in a relationship with ${partner ? partner.username : 'Unknown'}${married}`);
    }

    if (command === 'ship' || command === 'lovecalc' || command === 'comp') {
        const mentions = message.mentions.users.map(u => u);
        if (mentions.length < 2) return message.reply(`Usage: \`$${command} @user1 @user2\``);
        const [u1,u2] = mentions;
        // deterministic percent from ids
        const hash = Math.abs((u1.id + u2.id).split('').reduce((s,c)=>s+c.charCodeAt(0),0));
        const pct = (hash % 101);
        return message.channel.send(`💞 ${u1.username} + ${u2.username} = **${pct}%** compatibility`);
    }

    if (command === 'soulmate' || command === 'crushmeter') {
        const target = message.mentions.users.first() || message.author;
        const pct = Math.floor(Math.random()*101);
        return message.channel.send(`💘 ${target.username} score: **${pct}%**`);
    }

    if (command === 'matchmake') {
        const members = message.guild.members.cache.filter(m => !m.user.bot).map(m => m.user);
        if (members.length < 2) return message.reply('Not enough members to match.');
        const a = members[Math.floor(Math.random()*members.length)];
        let b = a;
        while (b.id === a.id) b = members[Math.floor(Math.random()*members.length)];
        return message.channel.send(`🔗 Matchmade: ${a.username} ❤️ ${b.username}`);
    }

    if (command === 'randomdate') {
        const ideas = ['Picnic at the park','Movie night','Cook together','Stargazing','Board game cafe','Beach walk','Virtual museum tour','Coffee and gallery'];
        return message.channel.send(`💡 Date idea: **${ideas[Math.floor(Math.random()*ideas.length)]}**`);
    }

    if (command === 'lovequote') {
        const quotes = ['Love is composed of a single soul inhabiting two bodies.','You know you are in love when you can no longer fall asleep because reality is finally better than your dreams.','Where there is love there is life.'];
        return message.channel.send(quotes[Math.floor(Math.random()*quotes.length)]);
    }

    if (command === 'rhint') {
        if (!activeRiddle || activeRiddle.channelId !== message.channel.id) return message.reply("❌ There's no active riddle in this channel.");

        // initialize hintsUsed counter if missing
        if (activeRiddle.hintsUsed === undefined) activeRiddle.hintsUsed = 0;

        // enforce max 2 public hints per riddle
        if (activeRiddle.hintsUsed >= 2) return message.reply("❌ No more hints available for this riddle.");

        const hint = activeRiddle.hints.shift();
        if (!hint) return message.reply("❌ No more hints available for this riddle.");

        activeRiddle.hintsUsed++;

        // Post hint publicly in the channel (visible to everyone)
        await message.channel.send(`💡 Riddle hint (${activeRiddle.hintsUsed}/2): ${hint}`);
        return;
    }

    if (command === 'creator') {
        // Reply to the user who invoked the command and mention the creator
        return message.reply("bot created by <@1355319107502866644>");
    }

    if (command === 'ping') {
        try {
            const gateway = Math.round(client.ws.ping);
            const roundTrip = Date.now() - message.createdTimestamp;
            message.reply(`🏓 Pong! Round-trip: **${roundTrip}ms** | Gateway: **${gateway}ms**`);
        } catch (e) { message.reply('🏓 Pong!'); }
        return;
    }

    if (command === 'autoclaimdaily') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.users.first();
        if (!target) return message.reply("Usage: `$autoclaimdaily @user` ");
        
        getUserData(data, target.id).autoClaim = true;
        saveCredits(data);
        message.reply(`✅ Auto-claim enabled for **${target.username}**!`);
        return;
    }

    if (command === 'unautoclaim') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.users.first();
        if (!target) return message.reply("Usage: `$unautoclaim @user` ");

        getUserData(data, target.id).autoClaim = false;
        saveCredits(data);
        message.reply(`❌ Auto-claim disabled for **${target.username}**.`);
        return;
    }

    if (command === 'profile') {
        try {
            const targetUser = message.mentions.users.first() || message.author;
            const targetMember = await message.guild.members.fetch(targetUser.id);
            const userEconomyData = getUserData(data, targetUser.id);

            const rownerRoles = ['1422695021752352860', '1442675108027174953'];
            const isAdmin = targetMember.roles.cache.has('1422695125355724890');
            const isRowner = targetMember.roles.cache.some(role => rownerRoles.includes(role.id));
            const hasBotAccess = targetMember.roles.cache.has('1453505064764440637');

            let permissions = [];
            if (isRowner) permissions.push('👑 Owner');
            if (isAdmin) permissions.push('🛡️ Admin');
            if (hasBotAccess) permissions.push('🤖 Bot Access');
            if (permissions.length === 0) permissions.push('👤 Member');

            const joinedDate = targetMember.joinedAt.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
            const createdDate = targetUser.createdAt.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
            
            const now = new Date();
            const ageInMs = now - targetUser.createdAt;
            const ageInDays = Math.floor(ageInMs / (1000 * 60 * 60 * 24));
            const ageDisplay = ageInDays > 365 ? `${(ageInDays / 365).toFixed(1)} years` : `${ageInDays} days`;

            const embed = {
                color: 0x5865F2,
                title: `${targetUser.username}'s Profile`,
                thumbnail: { url: targetUser.displayAvatarURL({ dynamic: true }) },
                fields: [
                    { name: 'User ID', value: targetUser.id, inline: true },
                    { name: 'Credits', value: userEconomyData.infCredits ? '∞' : formatAmount(userEconomyData.balance), inline: true },
                    { name: '🔥 Current Streak', value: `${userEconomyData.dailyStreak || 0} days`, inline: true },
                    { name: '🏆 Max Streak', value: `${userEconomyData.maxDailyStreak || 0} days`, inline: true },
                    { name: '📅 Joined Server', value: joinedDate, inline: true },
                    { name: '🎂 Account Age', value: `${createdDate} (${ageDisplay})`, inline: true },
                    { name: '🔑 Key Permissions', value: permissions.join(', ') }
                ],
                footer: { text: `Requested by ${message.author.username}` }
            };

            message.channel.send({ embeds: [embed] });
        } catch (err) {
            console.error('Error fetching profile:', err);
            message.reply('Failed to fetch profile.');
        }
        return;
    }

    if (command === 'welcomemsg') {
        // admin-only: only users with ADMIN_ROLE_ID or ManageGuild permission
        if (!message.member.roles.cache.has(ADMIN_ROLE_ID) && !message.member.permissions.has('ManageGuild'))
            return message.reply('❌ Only admins can use this command.');

        try {
            const targetUser = message.mentions.users.first() || message.author;
            const emb = new EmbedBuilder()
                .setTitle(`Welcome to Exotic and Kai's Hangout server! 👋`)
                .setDescription(`Welcome ${targetUser}!
We're now at **${message.guild.memberCount}** members!
Make sure to grab your roles below to get started!`)
                .setColor(0x2dd4bf)
                .setThumbnail(targetUser.displayAvatarURL({ size: 256 }));

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setLabel('Get Roles').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1442700628966113391'),
                new ButtonBuilder().setLabel('Rules').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1423050644356464732'),
                new ButtonBuilder().setLabel('Verify here!').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1451393379165274142')
            );

            await message.channel.send({ embeds: [emb], components: [row] });
        } catch (e) {
            console.error('welcomemsg error:', e);
            message.reply('Failed to generate welcome message preview.');
        }
        return;
    }

    if (command === 'clearmarkets') {
        if (!userData.marketListings || userData.marketListings.length === 0) return message.reply("No listings.");
        if (!userData.pocket) userData.pocket = [];
        userData.marketListings.forEach(item => {
            let pItem = userData.pocket.find(i => i.title === item.title);
            if (pItem) pItem.quantity += item.quantity;
            else userData.pocket.push({ title: item.title, quantity: item.quantity, description: item.description });
        });
        userData.marketListings = [];
        saveCredits(data);
        message.reply("✅ Cleared market listings to pocket!");
        return;
    }

    if (command === 'forceclearmarkets') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.users.first();
        if (!target) return message.reply("Usage: `$forceclearmarkets @user` ");
        const targetData = getUserData(data, target.id);
        if (!targetData.pocket) targetData.pocket = [];
        targetData.marketListings.forEach(item => {
            let pItem = targetData.pocket.find(i => i.title === item.title);
            if (pItem) pItem.quantity += item.quantity;
            else targetData.pocket.push({ title: item.title, quantity: item.quantity, description: item.description });
        });
        targetData.marketListings = [];
        saveCredits(data);
        message.reply(`✅ Cleared market for ${target.username}.`);
        return;
    }

    // Admin Commands ($addcredit, etc)
    if (command === 'addcredit') {
        if (!message.member.roles.cache.has(ADMIN_ROLE_ID)) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.users.first();
        const amount = parseAbbreviatedNumber(args[1]);
        if (!target || isNaN(amount)) return message.reply("Usage: `$addcredit @user <amount>`");
        const targetData = getUserData(data, target.id);
        addCreditPreserve(targetData, amount);
        saveCredits(data);
        message.reply(`✅ Added ${formatAmount(amount)} to ${target.username}.`);
        return;
    }

    if (command === 'infcredits') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.users.first();
        if (!target) return message.reply("Usage: `$infcredits @user` ");
        const u = getUserData(data, target.id);
        // Set to very large balance (100sx) and mark as infCredits
        const ONE_SX = 1e21;
        u.balance = 100 * ONE_SX; // 100sx
        u.infCredits = true;
        saveCredits(data);
        message.reply(`✅ ${target.username} now has ${formatAmount(u.balance)} credits (inf set).`);
        return;
    }

    if (command === 'uninfcredits') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.users.first();
        if (!target) return message.reply("Usage: `$uninfcredits @user` ");
        const u = getUserData(data, target.id);
        u.infCredits = false;
        u.balance = 0;
        saveCredits(data);
        message.reply(`✅ Infinite credits removed and balance reset to 0 for ${target.username}.`);
        return;
    }

    if (command === 'addlevel') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const amount = parseInt(args[1]);
        const target = message.mentions.users.first();
        if (!target || isNaN(amount)) return message.reply("Usage: `$addlevel @user <amount>`");
        const tData = getUserData(data, target.id);
        if (tData.level === Infinity) return message.reply("❌ User has infinite levels.");
        tData.level += amount;
        saveCredits(data);
        message.reply(`✅ Level updated for ${target.username}.`);
        return;
    }

    if (command === 'setlevel') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const level = parseInt(args[1]);
        const target = message.mentions.users.first();
        if (!target || isNaN(level)) return message.reply("Usage: `$setlevel @user <level>`");
        const tData = getUserData(data, target.id);
        const oldLevel = tData.level === Infinity ? Number.MAX_SAFE_INTEGER : Number(tData.level || 1);
        tData.level = level;
        tData.xp = 0;

        // milestone map (must match lvlinfo)
        const milestoneMap = {
            15: { reward: 1500000, roles: ['1460796882983850188'] },
            30: { reward: 5000000, roles: ['1460797095651840071'] },
            45: { reward: 15000000, roles: ['1460797145249747044','1460782249116045434'] },
            60: { reward: 50000000, roles: ['1460797207849599271'] },
            75: { reward: 150000000, roles: ['1460797274903810279'] },
            90: { reward: 500000000, roles: ['1460797344026067117'] },
            105:{ reward: 1500000000, roles: ['1460797414842564638'] },
            120:{ reward: 5000000000, roles: ['1460797528827101267','1422695125355724890'] }
        };

        // fetch member to manage roles
        const guild = message.guild;
        const member = await guild.members.fetch(target.id).catch(() => null);

        // For each milestone, if new level >= milestone and award not yet given, give reward and roles
        for (const [mlsStr, info] of Object.entries(milestoneMap)) {
            const mls = Number(mlsStr);
            const hadBefore = oldLevel >= mls;
            const hasNow = level >= mls;

            // assign or remove roles based on new level
            if (member && Array.isArray(info.roles)) {
                for (const rid of info.roles) {
                    try {
                        const role = guild.roles.cache.get(rid) || await guild.roles.fetch(rid).catch(() => null);
                        if (!role) continue;
                        if (hasNow) {
                            if (!member.roles.cache.has(role.id)) await member.roles.add(role.id).catch(() => null);
                        } else {
                            if (member.roles.cache.has(role.id)) await member.roles.remove(role.id).catch(() => null);
                        }
                    } catch (e) { console.error('setlevel role manage error', e); }
                }
            }

            // award credits if they have crossed into or are at the milestone and haven't received before
            tData.receivedMilestones = tData.receivedMilestones || {};
            if (hasNow && !tData.receivedMilestones[mls]) {
                const before = Number(tData.balance || 0);
                addCreditPreserve(tData, Number(info.reward || 0));
                saveCredits(data);
                const after = Number(tData.balance || 0);
                tData.receivedMilestones[mls] = true;
                // send a milestone embed to the level channel
                try {
                    const levelCh = await client.channels.fetch('1447033631821267059').catch(() => null);
                    if (levelCh) {
                        const emb = new EmbedBuilder()
                            .setTitle('✨ Level milestone awarded!')
                            .setDescription(`<@${target.id}> has been granted rewards for reaching level ${mls}.`)
                            .addFields({ name: 'Rewards', value: `${formatFullNumber(before)} -> ${formatFullNumber(after)}` })
                            .setColor(0x00CC66)
                            .setFooter({ text: `${target.username} | ${target.id}` });
                        await levelCh.send({ embeds: [emb] }).catch(() => null);
                    }
                } catch (e) { console.error('Error sending milestone embed on setlevel', e); }
            }
        }

        saveCredits(data);
        // post a level update embed to the level channel and ping the user
        try {
            const levelCh = await client.channels.fetch('1447033631821267059').catch(() => null);
            if (levelCh) {
                const lvl = tData.level === Infinity ? '∞' : Number(tData.level || 1);
                const totalXp = Math.floor(100 * ((lvl === '∞' ? 1 : (lvl - 1)) * (lvl === '∞' ? 1 : lvl) / 2) + (tData.xp || 0));
                const xpToNext = lvl === '∞' ? 0 : Math.max(0, getXPForNextLevel(Number(lvl)) - (tData.xp || 0));
                const emb = new EmbedBuilder()
                    .setTitle('✨ Level update')
                    .setDescription(`Well done, ${target.username}, your level was set to ${lvl}.`)
                    .setColor(0xFFD700)
                    .addFields({ name: '-- Stats --', value: `Total XP: ${formatFullNumber(totalXp)}\nXP to Next Level: ${formatFullNumber(xpToNext)}` })
                    .setFooter({ text: `${target.username} | ${target.id}` });
                await levelCh.send({ content: `<@${target.id}>`, embeds: [emb] }).catch(() => null);
            }
        } catch (e) { console.error('Error sending setlevel embed:', e); }

        message.reply(`✅ Level set to ${level} for ${target.username}. Roles/awards adjusted.`);
        return;
    }

    if (command === 'inflvls') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.users.first();
        if (!target) return message.reply("Usage: `$inflvls @user` ");
        const tData = getUserData(data, target.id);
        tData.infLevels = true;
        tData.level = Infinity;
        tData.xp = 0;

        // give inf level role
        try {
            const member = await message.guild.members.fetch(target.id).catch(() => null);
            if (member && INF_LEVEL_ROLE_ID) {
                const r = message.guild.roles.cache.get(INF_LEVEL_ROLE_ID) || await message.guild.roles.fetch(INF_LEVEL_ROLE_ID).catch(() => null);
                if (r) await member.roles.add(r.id).catch(() => null);
            }
            // also give No-XP role so they stop gaining XP while infinite levels are set
            try {
                if (member && NO_XP_ROLE_ID) {
                    const noxp = message.guild.roles.cache.get(NO_XP_ROLE_ID) || await message.guild.roles.fetch(NO_XP_ROLE_ID).catch(() => null);
                    if (noxp && !member.roles.cache.has(noxp.id)) await member.roles.add(noxp.id).catch(() => null);
                }
            } catch (e) { console.error('inflvls add no-xp role error', e); }
        } catch (e) { console.error('inflvls role add error', e); }

        // Award all milestone rewards and roles (mark as received)
        const milestoneMap = {
            15: { reward: 1500000, roles: ['1460796882983850188'] },
            30: { reward: 5000000, roles: ['1460797095651840071'] },
            45: { reward: 15000000, roles: ['1460797145249747044','1460782249116045434'] },
            60: { reward: 50000000, roles: ['1460797207849599271'] },
            75: { reward: 150000000, roles: ['1460797274903810279'] },
            90: { reward: 500000000, roles: ['1460797344026067117'] },
            105:{ reward: 1500000000, roles: ['1460797414842564638'] },
            120:{ reward: 5000000000, roles: ['1460797528827101267','1422695125355724890'] }
        };
        tData.receivedMilestones = tData.receivedMilestones || {};
        const member = await message.guild.members.fetch(target.id).catch(() => null);
        for (const [mlsStr, info] of Object.entries(milestoneMap)) {
            const mls = Number(mlsStr);
            if (!tData.receivedMilestones[mls]) {
                addCreditPreserve(tData, Number(info.reward || 0));
                tData.receivedMilestones[mls] = true;
            }
            // assign roles
            if (member && Array.isArray(info.roles)) {
                for (const rid of info.roles) {
                    try {
                        const r = message.guild.roles.cache.get(rid) || await message.guild.roles.fetch(rid).catch(() => null);
                        if (r) await member.roles.add(r.id).catch(() => null);
                    } catch (e) { console.error('inflvls assign milestone role', e); }
                }
            }
        }

        saveCredits(data);
        // post an embed to the level channel announcing infinite levels (ping user)
        try {
            const levelCh = await client.channels.fetch('1447033631821267059').catch(() => null);
            if (levelCh) {
                const emb = new EmbedBuilder()
                    .setTitle('✨ Infinite Levels Granted')
                    .setDescription(`<@${target.id}> has been granted Infinite Levels and awarded all milestone rewards/roles.`)
                    .setColor(0x00CC66)
                    .setFooter({ text: `${target.username} | ${target.id}` });
                await levelCh.send({ embeds: [emb], content: `<@${target.id}>` }).catch(() => null);
            }
        } catch (e) { console.error('Error sending inflvls embed:', e); }

        message.reply(`✅ ${target.username} now has infinite levels and was awarded all milestone rewards/roles.`);
        return;
    }

    if (command === 'uninflvls') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.users.first();
        if (!target) return message.reply("Usage: `$uninflvls @user` ");
        const tData = getUserData(data, target.id);
        tData.infLevels = false;
        tData.level = 1;
        tData.xp = 0;
        // remove inf-level role if present
        try {
            const member = await message.guild.members.fetch(target.id).catch(() => null);
            if (member && INF_LEVEL_ROLE_ID) {
                const r = message.guild.roles.cache.get(INF_LEVEL_ROLE_ID) || await message.guild.roles.fetch(INF_LEVEL_ROLE_ID).catch(() => null);
                if (r && member.roles.cache.has(r.id)) await member.roles.remove(r.id).catch(() => null);
            }
            // also remove No-XP role so they resume gaining XP
            try {
                if (member && NO_XP_ROLE_ID) {
                    const noxp = message.guild.roles.cache.get(NO_XP_ROLE_ID) || await message.guild.roles.fetch(NO_XP_ROLE_ID).catch(() => null);
                    if (noxp && member.roles.cache.has(noxp.id)) await member.roles.remove(noxp.id).catch(() => null);
                }
            } catch (e) { console.error('uninflvls remove no-xp role error', e); }
        } catch (e) { console.error('uninflvls role remove error', e); }

        saveCredits(data);
        message.reply(`❌ Infinite levels removed for ${target.username}.`);
        return;
    }

    if (command === 'noxp') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.members.first();
        if (!target) return message.reply("Usage: `$noxp @user` ");
        if (!NO_XP_ROLE_ID) return message.reply('❌ NO_XP_ROLE_ID is not configured. Set process.env.NO_XP_ROLE_ID to the role ID.');
        const role = message.guild.roles.cache.get(NO_XP_ROLE_ID);
        if (!role) return message.reply('❌ Configured NO_XP_ROLE_ID not found in this guild.');
        await target.roles.add(role).catch(err => { console.error(err); message.reply('❌ Failed to add No XP role.'); });
        message.reply(`✅ Gave No XP role to ${target.user.username}.`);
        return;
    }

    if (command === 'unnoxp') {
        if (!message.member.roles.cache.has('1422695125355724890')) return message.reply("❌ Only admins can use this command.");
        const target = message.mentions.members.first();
        if (!target) return message.reply("Usage: `$unnoxp @user` ");
        if (!NO_XP_ROLE_ID) return message.reply('❌ NO_XP_ROLE_ID is not configured. Set process.env.NO_XP_ROLE_ID to the role ID.');
        const role = message.guild.roles.cache.get(NO_XP_ROLE_ID);
        if (!role) return message.reply('❌ Configured NO_XP_ROLE_ID not found in this guild.');
        await target.roles.remove(role).catch(err => { console.error(err); message.reply('❌ Failed to remove No XP role.'); });
        message.reply(`✅ Removed No XP role from ${target.user.username}.`);
        return;
    }

    if (command === 'forcewarn') {
        const canForceWarn = message.member.roles.cache.some(role => FORCE_COMMANDS_ROLE_IDS.includes(role.id));
        if (!canForceWarn) return message.reply("❌ Only rowners can use this command.");

        const target = message.mentions.users.first();
        const reason = args.slice(1).join(" ") || "No reason provided";
        if (!target) return message.reply("Usage: `$forcewarn @user <reason>`");

        const warns = loadWarns();
        if (!warns[target.id]) warns[target.id] = [];
        warns[target.id].push({ reason, moderator: message.author.tag, timestamp: new Date().toISOString() });
        saveWarns(warns);
        message.reply(`✅ Force warned **${target.username}** for: ${reason}`);
        return;
    }

    if (command === 'forcemute') {
        const canForceMute = message.member.roles.cache.some(role => FORCE_COMMANDS_ROLE_IDS.includes(role.id));
        if (!canForceMute) return message.reply("❌ Only rowners can use this command.");

        const target = message.mentions.members.first();
        const durationStr = args[1];
        if (!target || !durationStr) return message.reply("Usage: `$forcemute @user <duration>`");
        
        const duration = ms(durationStr);
        if (!duration) return message.reply("❌ Invalid duration.");
        
        await target.timeout(duration, `Force muted by ${message.author.tag}`);
        message.reply(`🔇 Force muted ${target.user.username} for ${durationStr}.`);
        return;
    }

    if (command === 'warn') {
        const isAdmin = message.member.roles.cache.has('1422695125355724890');
        const canForceWarn = message.member.roles.cache.some(role => FORCE_COMMANDS_ROLE_IDS.includes(role.id));
        if (!isAdmin && !canForceWarn) return message.reply("❌ You do not have permission to warn users.");

        const target = message.mentions.users.first();
        const reason = args.slice(1).join(" ") || "No reason provided";
        if (!target) return message.reply("Usage: `$warn @user <reason>`");

        const warns = loadWarns();
        if (!warns[target.id]) warns[target.id] = [];
        warns[target.id].push({ reason, moderator: message.author.tag, timestamp: new Date().toISOString() });
        saveWarns(warns);
        message.reply(`✅ Warned **${target.username}** for: ${reason}`);
        return;
    }

    if (command === 'warns') {
        const target = message.mentions.users.first() || message.author;
        const warns = loadWarns()[target.id] || [];
        if (warns.length === 0) return message.reply(`${target.username} has 0 warns.`);
        const list = warns.map((w, i) => `**${i + 1}.** ${w.reason} (by ${w.moderator})`).join("\n");
        message.reply({
            embeds: [new EmbedBuilder().setTitle(`${target.username}'s Warns`).setDescription(list).setColor(0xFF0000)]
        });
        return;
    }

    if (command === 'clearwarn') {
        const target = message.mentions.users.first();
        const index = parseInt(args[1]) - 1;
        if (!target || isNaN(index)) return message.reply("Usage: `$clearwarn @user <warn#>`");
        const warns = loadWarns();
        if (warns[target.id]) {
            warns[target.id].splice(index, 1);
            saveWarns(warns);
            message.reply("✅ Cleared warn.");
        }
        return;
    }

    if (command === 'clearwarns') {
        const isAdmin = message.member.roles.cache.has(ADMIN_ROLE_ID);
        const canForceWarn = message.member.roles.cache.some(role => FORCE_COMMANDS_ROLE_IDS.includes(role.id));
        if (!isAdmin && !canForceWarn) return message.reply("❌ You do not have permission to clear warns.");

        const target = message.mentions.users.first();
        if (!target) return message.reply("Usage: `$clearwarns @user`");

        const warns = loadWarns();
        if (warns[target.id]) {
            delete warns[target.id];
            saveWarns(warns);
            message.reply(`✅ Cleared all warns for **${target.username}**.`);
        } else {
            message.reply(`${target.username} has no warns.`);
        }
        return;
    }

    if (command === 'mute') {
        const target = message.mentions.members.first();
        const durationStr = args[1];
        if (!target || !durationStr) return message.reply("Usage: `$mute @user <duration>`");
        const duration = ms(durationStr);
        if (!duration) return message.reply("❌ Invalid duration.");
        await target.timeout(duration, `Muted by ${message.author.tag}`);
        message.reply(`Muted ${target.user.username} for ${durationStr}.`);
        return;
    }

    if (command === 'unmute') {
        const target = message.mentions.members.first();
        if (!target) return message.reply("Usage: `$unmute @user` ");
        await target.timeout(null);
        message.reply(`Unmuted ${target.user.username}.`);
        return;
    }

    if (command === 'purge') {
        if (!message.member.permissions.has('ManageMessages')) return message.reply("❌ No permission.");
        const amount = parseInt(args[0]);
        if (isNaN(amount) || amount <= 0 || amount > 100) return message.reply("Usage: `$purge <1-100>`");
        await message.channel.bulkDelete(amount, true);
        return;
    }

    // Starboard info command
    if (command === 'starinfo') {
        try {
            const STARBOARD_CHANNEL_ID = '1460800260107669637';
            const NOTIFY_CHANNEL_ID = '1460801014323089480';
            const ALERT_SOURCE_CHANNEL_ID = '1460800896173740285';

            async function resolveChannelText(id) {
                try {
                    const ch = await client.channels.fetch(id).catch(() => null);
                    if (!ch) return `Unknown (<#${id}>)`;
                    // channel.toString() renders a mention for text channels
                    return `${ch.toString()}${ch.name ? ` (${ch.name})` : ''}`;
                } catch (e) {
                    console.error('resolveChannelText error for', id, e);
                    return `Unknown (<#${id}>)`;
                }
            }

            // prefer the resolved starboard channel as a visible fallback for unknowns
            const starChObj = await client.channels.fetch(STARBOARD_CHANNEL_ID).catch(() => null);
            const starChTextResolved = starChObj ? `${starChObj.toString()}${starChObj.name ? ` (${starChObj.name})` : ''}` : `<#${STARBOARD_CHANNEL_ID}>`;

            const notifyChTextRaw = await resolveChannelText(NOTIFY_CHANNEL_ID);
            const alertSourceTextRaw = await resolveChannelText(ALERT_SOURCE_CHANNEL_ID);
            // if either resolved to Unknown, replace with the starboard channel mention/resolved text
            const notifyChText = notifyChTextRaw.startsWith('Unknown') ? starChTextResolved : notifyChTextRaw;
            const alertSourceText = alertSourceTextRaw.startsWith('Unknown') ? starChTextResolved : alertSourceTextRaw;

            const emb = new EmbedBuilder()
                .setTitle('Starboard System — Info')
                .setDescription('When a message receives a ⭐ reaction it is forwarded to the Starboard channel.')
                .addFields(
                    { name: 'Starboard Channel', value: starChTextResolved , inline: false },
                    { name: 'Admin Ping Channel', value: notifyChText, inline: false },
                    { name: 'Special Alert Source', value: `${alertSourceText} → ${notifyChText}
If a user with the admin role <@&${ADMIN_ROLE_ID}> reacts with ⭐ in the source channel, the notify channel will receive an @here alert.`, inline: false }
                )
                .setColor(0xFFD700);
            await message.reply({ embeds: [emb] });
        } catch (e) { console.error('starinfo error', e); try { message.reply('Error showing starboard info.'); } catch (_) {} }
        return;
    }
});

// Starboard: forward starred messages and handle special admin notifications
client.on('messageReactionAdd', async (reaction, user) => {
    try {
        if (user.bot) return;
        if (reaction.partial) await reaction.fetch();
        if (reaction.message && reaction.message.partial) await reaction.message.fetch();
    } catch (e) { /* ignore fetch errors */ }

    const emojiName = reaction.emoji && (reaction.emoji.name || reaction.emoji.toString());
    const isStar = emojiName === '⭐' || emojiName === 'star' || emojiName === ':star:';
    if (!isStar) return;
    const msg = reaction.message;
    if (!msg || !msg.guild) return;

    console.log(`[star] reaction by ${user.id} on msg ${msg.id} in channel ${msg.channel.id} emoji=${emojiName}`);

    // Ignore reactions that occur inside the configured ignored channels
    if (STARBOARD_WHITELIST.has(msg.channel.id)) return;

    // Blacklist messages that mention everyone or here
    try {
        if (msg.mentions && msg.mentions.everyone) return;
        const contentLower = (msg.content || '').toLowerCase();
        if (contentLower.includes('@here') || contentLower.includes('@everyone')) return;
    } catch (e) {}

    const STARBOARD_CHANNEL_ID = '1460800260107669637';

    // If reaction occurred inside the starboard channel, run role-based notifications only
    if (msg.channel.id === STARBOARD_CHANNEL_ID) {
        try {
                if (starboardProcessed.has(msg.id)) {
                    console.log('[star] message already processed, skipping notify for', msg.id);
                    return; // already handled
                }
            const member = await msg.guild.members.fetch(user.id).catch(() => null);
            // try to fetch notify channel from the same guild first (more reliable for permissions)
            let notifyCh = null;
            const NOTIFY_CHANNEL_ID = '1460801014323089480';
            try { notifyCh = await msg.guild.channels.fetch(NOTIFY_CHANNEL_ID).catch(() => null); } catch (e) { notifyCh = null; }
            if (!notifyCh) {
                try { notifyCh = await client.channels.fetch(NOTIFY_CHANNEL_ID).catch(() => null); } catch (e) { notifyCh = null; }
            }
            console.log('[star] notify branch entered for', msg.id, 'reactor', user.id, 'member?', !!member, 'notifyCh?', !!notifyCh);
            if (!notifyCh) {
                console.error('[star] notifyCh not found (1460801014323089480) — falling back to starboard channel');
                // fallback: use the starboard channel so notifications still appear somewhere visible
                try { notifyCh = await client.channels.fetch(STARBOARD_CHANNEL_ID).catch(() => null); } catch (e) { notifyCh = null; }
                if (notifyCh) console.log('[star] fallback notifyCh is starboard', STARBOARD_CHANNEL_ID);
            }
            if (!member) { console.error('[star] member fetch failed for', user.id); }
            // ensure channel supports send
            if (notifyCh && typeof notifyCh.send !== 'function') {
                console.error('[star] notifyCh exists but is not a text channel or bot lacks access:', notifyCh.id);
                notifyCh = null;
            }
            if (!notifyCh || !member) return;

            // If reactor has the special affection role, send @here alert
            console.log('[star] reactor roles:', member.roles.cache.map(r=>r.id));
            if (member.roles.cache.has('1460800896173740285')) {
                try {
                    console.log('[star] sending affection alert for', msg.id, 'reactor', user.id);
                    await notifyCh.send('@here\n‼️ SOMEONE\'S BEING SHOWN AFFECTION LOOK ‼️');
                } catch (e) { console.error('Error sending affection alert:', e); }
                starboardProcessed.add(msg.id);
                try { if (starboardMap.has(msg.id)) starboardProcessed.add(starboardMap.get(msg.id)); } catch (e) {}
                return;
            }

            // If reactor has the admin/star role, send congrats ping/message
            if (member.roles.cache.has('1422695125355724890')) {
                try {
                    console.log('[star] sending congrats for', msg.id, 'reactor', user.id);
                    await notifyCh.send(`<#1460801014323089480>\nCongrats! You're a true star! ⭐`);
                } catch (e) { console.error('Error sending congrats message:', e); }
                starboardProcessed.add(msg.id);
                try { if (starboardMap.has(msg.id)) starboardProcessed.add(starboardMap.get(msg.id)); } catch (e) {}
                return;
            }
        } catch (e) { console.error('Starboard notify error:', e); }

        return;
    }

    // Otherwise (reaction in non-ignored channels), forward the message to starboard once
    try {
        if (starboardProcessed.has(msg.id)) return;
        const starCh = await client.channels.fetch(STARBOARD_CHANNEL_ID).catch(() => null);
        if (!starCh) return;

        let mentionsText = '';
        if (msg.mentions && msg.mentions.roles && msg.mentions.roles.size > 0) {
            mentionsText = msg.mentions.roles.map(r => `<@&${r.id}>`).join(' ') + '\n';
        }
        const forwardContent = `${mentionsText}> ${msg.content || ''}`;

        const emb = new EmbedBuilder()
            .setAuthor({ name: msg.author.username, iconURL: msg.author.displayAvatarURL({ dynamic: true }) })
            .setDescription(msg.content || '\u200b')
            .addFields({ name: 'Original', value: `In <#${msg.channel.id}> • [Jump to message](${msg.url})` })
            .setTimestamp(msg.createdAt)
            .setColor(0xFFFF66);

        try {
            if (msg.attachments && msg.attachments.size > 0) {
                const first = msg.attachments.first();
                if (first && first.url) emb.setImage(first.url);
            }
        } catch (e) {}

        const sent = await starCh.send({ content: forwardContent, embeds: [emb] }).catch(() => null);
        if (sent) {
            try {
                await sent.react('⭐');
                console.log('[star] reacted to forwarded message', sent.id);
            } catch (e) { console.error('Failed to react to forwarded message:', e); }
            // mark original message id as processed and map original<->forwarded
            try {
                starboardProcessed.add(msg.id);
                starboardMap.set(msg.id, sent.id);
                starboardMap.set(sent.id, msg.id);
            } catch (e) { console.error('Error setting starboard map/processed:', e); }
        } else {
            console.log('[star] forward send returned null for', msg.id);
        }
    } catch (e) { console.error('Starboard forward error:', e); }
});

// On ready: perform startup star-check and assign role to reactors of a specific message
client.once('ready', async () => {
    try {
        console.log(`Ready: ${client.user ? client.user.tag : 'bot'}`);
        const GUILD_ID = '1422693384648134668';
        const CHANNEL_ID = '1442700628966113391';
        const MESSAGE_ID = '1460815301040935024';
        // Role to give to reactors on startup (starboarder role)
        const ROLE_ID_TO_GIVE = '1460800896173740285';

        const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
        if (!guild) return console.error('Startup star-check: guild not found');

        const channel = await client.channels.fetch(CHANNEL_ID).catch(() => null);
        // safe text-channel check: ensure channel exists and supports send
        if (!channel || typeof channel.send !== 'function') return console.error('Startup star-check: channel not found or not text');

        const msg = await channel.messages.fetch(MESSAGE_ID).catch(() => null);
        if (!msg) return console.error('Startup star-check: message not found');

        // React with star
        try { await msg.react('⭐').catch(() => {}); } catch (e) {}

        // Find the star reaction
        const reaction = msg.reactions.cache.get('⭐') || msg.reactions.cache.find(r => r.emoji && (r.emoji.name === '⭐' || r.emoji.toString() === '⭐'));
        if (!reaction) return console.log('Startup star-check: no star reactions present');

        // Fetch users who reacted
        const users = await reaction.users.fetch().catch(() => null);
        if (!users) return console.log('Startup star-check: could not fetch reaction users');

        for (const [uid, user] of users) {
            try {
                if (user.bot) continue;
                const member = await guild.members.fetch(uid).catch(() => null);
                if (!member) continue;
                if (!member.roles.cache.has(ROLE_ID_TO_GIVE)) {
                    await member.roles.add(ROLE_ID_TO_GIVE).catch(err => { console.error('Failed adding role on startup for', uid, err); });
                }
            } catch (e) { console.error('Error assigning startup star role:', e); }
        }

        console.log('Startup star-check completed.');
    } catch (e) { console.error('Startup star-check unexpected error:', e); }
});

// Read token from environment variables for safety. Do NOT hardcode tokens in source.
const TOKEN = process.env.DISCORD_TOKEN || process.env.BOT_TOKEN || process.env.TOKEN;
if (!TOKEN) {
    console.error('No bot token provided. Set the DISCORD_TOKEN or BOT_TOKEN environment variable and restart the process.');
    process.exit(1);
}
client.login(TOKEN).catch(err => console.error('Login failed:', err));

// --- Welcome & Leave messages ---
client.on('guildMemberAdd', async member => {
    try {
        const ch = await client.channels.fetch(welcomeChannelId).catch(() => null);
        if (!ch) return;
        const emb = new EmbedBuilder()
            .setTitle(`Welcome to Exotic and Kai's Hangout server! 👋`)
            .setDescription(`Welcome ${member.user}!
We're now at **${member.guild.memberCount}** members!
Make sure to verify and grab your roles below to get started!`)
            .setColor(0x2dd4bf)
            .setThumbnail(member.user.displayAvatarURL({ size: 256 }));

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setLabel('Get Roles').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1442700628966113391'),
            new ButtonBuilder().setLabel('Rules').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1423050644356464732'),
            new ButtonBuilder().setLabel('Verify here!').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1451393379165274142')
        );

        await ch.send({ embeds: [emb], components: [row] }).catch(() => {});
    } catch (e) { console.error('Welcome message error:', e); }
});

client.on('guildMemberRemove', async member => {
    try {
        const ch = await client.channels.fetch(welcomeChannelId).catch(() => null);
        if (!ch) return;
        const emb = new EmbedBuilder()
            .setTitle(`Goodbye from Exotic and Kai's Hangout 👋`)
            .setDescription(`Goodbye ${member.user}, we hope you enjoyed your stay!`)
            .setColor(0xff6666)
            .setThumbnail(member.user.displayAvatarURL({ size: 256 }));

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setLabel('Get Roles').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1442700628966113391'),
            new ButtonBuilder().setLabel('Rules').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1423050644356464732'),
            new ButtonBuilder().setLabel('Verify here!').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/1422693384648134668/1451393379165274142')
        );

        await ch.send({ embeds: [emb], components: [row] }).catch(() => {});
    } catch (e) { console.error('Leave message error:', e); }
});


