const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'server', 'persistent_data');

function isDataJson(name) {
  const skip = ['package.json', 'package-lock.json', 'tsconfig.json'];
  if (!name.toLowerCase().endsWith('.json')) return false;
  if (skip.includes(name)) return false;
  if (name.startsWith('.')) return false;
  return true;
}

function main() {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  const files = fs.readdirSync(ROOT).filter(isDataJson);
  if (files.length === 0) {
    console.log('No JSON data files found in root.');
    return;
  }

  const summary = [];

  for (const f of files) {
    try {
      const src = path.join(ROOT, f);
      const dest = path.join(OUT_DIR, f);
      const content = fs.readFileSync(src, 'utf8');
      JSON.parse(content);
      fs.writeFileSync(dest, content, 'utf8');
      summary.push({ file: f, status: 'copied' });
    } catch (err) {
      summary.push({ file: f, status: 'error', message: String(err) });
    }
  }

  console.log('Sync complete. Results:');
  for (const s of summary) {
    if (s.status === 'copied') console.log(' - ' + s.file + ': copied');
    else console.log(' - ' + s.file + ': ' + s.status + ' (' + s.message + ')');
  }
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
}

module.exports = { main };
