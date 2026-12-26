import { createSHA256 } from 'hash-wasm';
import { serve } from '../engines/protocol';

/** Big enough to be quick, small enough that memory stays level for a file of any size. */
const PIECE = 8 * 1024 * 1024;

serve<File, never, string>(async (file, { progress }) => {
  const hash = await createSHA256();
  hash.init();
  for (let at = 0; at < file.size; at += PIECE) {
    hash.update(new Uint8Array(await file.slice(at, at + PIECE).arrayBuffer()));
    progress('Making a fingerprint of the file', Math.min(at + PIECE, file.size), file.size);
  }
  return hash.digest('hex');
});
