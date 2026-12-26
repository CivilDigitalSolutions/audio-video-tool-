// Downloads the Whisper files into public/models (git-ignored) so that this site hosts them.
// Only the build contacts Hugging Face. Every file must match its recorded SHA-256.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { modelDir, models } from './models.mjs';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const ATTEMPTS = 6;

async function matches(path, [size, sha256]) {
  if (!existsSync(path) || statSync(path).size !== size) return false;
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex') === sha256;
}

async function download(url, path, expected) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(`${path}.part`));
      if (!(await matches(`${path}.part`, expected))) throw new Error('the file does not match its recorded SHA-256');
      renameSync(`${path}.part`, path);
      return;
    } catch (error) {
      rmSync(`${path}.part`, { force: true });
      if (attempt === ATTEMPTS) throw new Error(`Could not download ${url}: ${error.message}`, { cause: error });
      console.log(`Retrying ${url} (${error.message})`);
      await wait(attempt * 10_000);
    }
  }
}

// Vite copies this whole folder into the site, so remove anything that is no longer listed.
const wanted = new Set(models.flatMap((model) => Object.keys(model.files).map((name) => join(out, modelDir(model), name))));
mkdirSync(join(out, 'models'), { recursive: true });
for (const entry of readdirSync(join(out, 'models'), { recursive: true, withFileTypes: true })) {
  const path = join(entry.parentPath, entry.name);
  if (entry.isFile() && !wanted.has(path)) rmSync(path);
}
let fetched = 0;
for (const model of models) {
  for (const [name, expected] of Object.entries(model.files)) {
    const path = join(out, modelDir(model), name);
    if (await matches(path, expected)) continue;
    mkdirSync(dirname(path), { recursive: true });
    await download(`https://huggingface.co/${model.repo}/resolve/${model.revision}/${name}`, path, expected);
    fetched++;
  }
}
console.log(`Whisper files checked, ${fetched} downloaded`);
