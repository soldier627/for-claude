import fs from 'fs';
const src = fs.readFileSync('./bot.js', 'utf8');
function count(ch){return (src.split(ch).length-1)}
console.log('chars:', src.length);
console.log('lines:', src.split('\n').length);
console.log('{ count:', count('{'));
console.log('} count:', count('}'));
console.log('` count:', count('`'));
console.log("' count:", count("'"));
console.log('" count:', count('"'));

// show surrounding lines for any unterminated backtick (heuristic)
let bt = 0; let errLine = -1;
const lines = src.split('\n');
for (let i=0;i<lines.length;i++){
  for (const ch of lines[i]) if (ch==='`') bt++;
  if (bt%2!==0) errLine = i+1;
}
if (errLine!==-1) console.log('Possible open backtick at or after line', errLine);
else console.log('No obvious open backtick detected by simple heuristic');

// print last 40 lines
console.log('\n--- last 40 lines of bot.js ---');
console.log(lines.slice(-40).join('\n'));
