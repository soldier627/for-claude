const fs = require('fs');
const path = 'bot.js';
let s = fs.readFileSync(path, 'utf8');
// Remove stray backticked AFK help lines that may have been inserted accidentally
s = s.replace(/^\s*`\$afklist` - List AFK users \(admin only\)\r?\n/mg, '');
s = s.replace(/^\s*`\$afkremove` @user - Remove AFK for a user \(admin only\)\r?\n/mg, '');
fs.writeFileSync(path, s, 'utf8');
console.log('fix_bot_afk_lines: done');
