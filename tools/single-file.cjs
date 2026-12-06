// Fold the production build into one self-contained HTML file (dist-single/index.html),
// for hosts that serve a single document. Run after `npm run build`.
const fs = require('fs');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
let html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');

html = html.replace(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/g, (_m, file) => {
  const css = fs.readFileSync(path.join(dist, file), 'utf8');
  return `<style>\n${css}\n</style>`;
});
let scripts = '';
html = html.replace(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g, (_m, file) => {
  const js = fs.readFileSync(path.join(dist, file), 'utf8');
  if (js.includes('</script')) throw new Error(`${file} contains a closing script tag and cannot be inlined as is`);
  scripts += `<script type="module">\n${js}\n</script>\n`;
  return '';
});
// The script must come after the canvas it looks up.
// A function, not a string: the bundle contains "$&" and friends, which replace() would expand.
html = html.replace('</body>', () => `${scripts}</body>`);
if (/(src|href)="\.\//.test(html)) throw new Error('an asset reference was left behind');

const out = path.join(__dirname, '..', 'dist-single');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log(`dist-single/index.html ${(html.length / 1024).toFixed(0)} kB`);
