const fs = require('fs');
const path = 'bot.js';
let s = fs.readFileSync(path, 'utf8');
// Remove stray escaped-backtick AFK help lines that were accidentally inserted
// lines are stored like: \`$afklist\` - List AFK users (admin only)
s = s.replace(/^\s*\\`\$afklist\\` - List AFK users \(admin only\)\r?\n/mg, '');
s = s.replace(/^\s*\\`\$afkremove\\` @user - Remove AFK for a user \(admin only\)\r?\n/mg, '');
fs.writeFileSync(path, s, 'utf8');
console.log('fix_bot_afk_lines.cjs: done');
