import fs from 'fs';
const src = fs.readFileSync('./bot.js', 'utf8');
const lines = src.split('\n');
let balance = 0; let maxBal = 0; let maxLine = 0;
for (let i=0;i<lines.length;i++){
  const line = lines[i];
  for (const ch of line){ if (ch==='{') balance++; if (ch==='}') balance--; }
  if (balance>maxBal){ maxBal=balance; maxLine=i+1; }
}
console.log('Final balance { - } =', balance);
console.log('Max nesting', maxBal, 'at line', maxLine);
console.log('Context around max line:');
console.log(lines.slice(Math.max(0,maxLine-5), maxLine+5).join('\n'));
