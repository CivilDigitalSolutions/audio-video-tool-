// Copies the engine files out of node_modules into public/engines (git-ignored).
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engines } from './engines.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'engines');
rmSync(out, { recursive: true, force: true });
for (const { dir, files } of Object.values(engines)) {
  mkdirSync(join(out, dir), { recursive: true });
  for (const [from, name] of files) copyFileSync(join(from, name), join(out, dir, name));
}
console.log(`Engine files copied to ${out}`);
