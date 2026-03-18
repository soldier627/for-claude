const fs = require('fs');
const path = 'bot.js';
let s = fs.readFileSync(path, 'utf8');
const idx = s.indexOf('welcomemsg');
if (idx !== -1) {
  // find start of the line containing 'welcomemsg'
  const lineStart = s.lastIndexOf('\n', idx) + 1;
  const insertText = "`$afklist` - List AFK users (admin only)\n`$afkremove` @user - Remove AFK for a user (admin only)\n";
  s = s.slice(0, lineStart) + insertText + s.slice(lineStart);
  fs.writeFileSync(path, s, 'utf8');
  console.log('insert_afk_admin_help3.cjs: inserted before welcomemsg');
} else {
  console.log('welcomemsg not found');
}
