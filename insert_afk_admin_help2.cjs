const fs = require('fs');
const path = 'bot.js';
let s = fs.readFileSync(path, 'utf8');
const needle = "\\`$clown\\` @user - Roast a user (embed roast; one-time reply on their next message)";
if (s.includes(needle)) {
  s = s.replace(needle, needle + '\n\\`$afklist\\` - List AFK users (admin only)\n\\`$afkremove\\` @user - Remove AFK for a user (admin only)');
  fs.writeFileSync(path, s, 'utf8');
  console.log('insert_afk_admin_help2.cjs: inserted');
} else {
  console.log('needle not found');
}
