// Fails the build if a dependency brings back a tracker or CDN, or a secret-shaped string appears.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { engines } from './engines.mjs';
import { modelDir, models } from './models.mjs';

const BANNED = [
  [/odml\.pa\.googleapis\.com/, 'MediaPipe usage logging (1.0.0 and later). Stay on 0.10.35.'],
  [/google-analytics\.com|googletagmanager\.com|sentry\.io/, 'an analytics endpoint'],
  [/\bhf_[A-Za-z0-9]{30,}|\bgh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY/, 'something that looks like a secret', true],
];
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

let failed = false;
const files = walk('dist');
for (const file of files.filter((f) => /\.(js|mjs|html|css|json|webmanifest)$/.test(f))) {
  const text = readFileSync(file, 'utf8');
  for (const [pattern, why, ownCodeOnly] of BANNED) {
    // Base64 WASM in the vendored engines matches key patterns by chance.
    if (ownCodeOnly && file.startsWith(join('dist', 'engines'))) continue;
    if (pattern.test(text)) {
      console.error(`${file} contains ${why}`);
      failed = true;
    }
  }
}
if (!readFileSync('dist/index.html', 'utf8').replaceAll('&#39;', "'").includes("connect-src 'self';")) {
  console.error('dist/index.html does not limit connections to this site');
  failed = true;
}
// npm skips "prebuild" style steps when install scripts are off, so confirm the engines were copied.
const expected = Object.values(engines).flatMap(({ dir, files: copied }) => copied.map(([, name]) => join('dist', 'engines', dir, name)));
const hosted = models.flatMap((model) => Object.keys(model.files).map((name) => join('dist', modelDir(model), name)));
for (const needed of [...expected, ...hosted, join('dist', 'licences.txt')]) {
  if (!files.includes(needed)) {
    console.error(`${needed} is missing. Run npm run engines.`);
    failed = true;
  }
}
// A glob library upgrade once made the service worker skip every script, with no warning.
const serviceWorker = readFileSync('dist/sw.js', 'utf8');
for (const name of readdirSync('dist/assets').filter((n) => /\.(js|css)$/.test(n) && !/\.worker-/.test(n))) {
  if (!serviceWorker.includes(`assets/${name}`)) {
    console.error(`dist/sw.js does not store assets/${name}, so the app would not open offline`);
    failed = true;
  }
}
const megabytes = files.reduce((sum, file) => sum + statSync(file).size, 0) / 1e6;
if (megabytes > 950) {
  console.error(`dist is ${Math.round(megabytes)} MB. GitHub Pages allows 1 GB.`);
  failed = true;
}
if (failed) process.exit(1);
console.log(`dist checked: ${files.length} files, ${Math.round(megabytes)} MB, no trackers or secrets, app stored for offline use`);
