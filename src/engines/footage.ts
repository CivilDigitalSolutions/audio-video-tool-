import type { InputVideoTrack } from 'mediabunny';
import { probeMedia } from '../lib/decode';
import { UserError, abortError, isAbort, throwIfAborted } from '../lib/errors';
import { sampleFrames } from './frames';

export type Picture = HTMLCanvasElement | OffscreenCanvas;

export interface FootageFrame {
  time: number;
  canvas: Picture;
}

export interface Footage {
  duration: number;
  /** Pictures roughly every `interval` seconds from `start`. Use each one before asking for the next. */
  frames(start: number, interval: number, signal: AbortSignal, onDamage: (seconds: number) => void): AsyncGenerator<FootageFrame>;
  close(): void;
}

const MAX_WIDTH = 1920;
/** Damaged footage can leave the browser's decoder waiting for ever, so give up on a picture after this. */
const STALLED_MS = 20_000;
/** Seconds to jump over damage. It doubles until something can be read again. */
const FIRST_SKIP = 2;
const CONVERT = 'Export it again from the recorder as MP4 (H.264), or convert it with another app, then add it again.';

/**
 * Opens footage of any length. Only the parts being checked are read from the disk, so memory
 * use does not grow with the length of the file.
 */
export async function openFootage(file: File): Promise<Footage> {
  const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) {
      throw new UserError('format', 'This file type is not supported, or the file is damaged.', CONVERT);
    }
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new UserError('no-video', 'This file has no pictures in it.', 'Choose a video file.');
    if (!('VideoDecoder' in globalThis) || !(await track.canDecode())) {
      const codec = await track.getCodec();
      const name = codec === 'hevc' ? 'H.265' : (codec?.toUpperCase() ?? 'an unknown format');
      throw new UserError('codec', `Your browser cannot read the pictures in this file (${name}).`, CONVERT);
    }
    return await fromTrack(track, () => input.dispose());
  } catch (error) {
    input.dispose();
    if (isAbort(error)) throw error;
    // The browser's own player sometimes reads a file that the faster route cannot.
    const played = await fromPlayer(file);
    if (played) return played;
    if (error instanceof UserError) throw error;
    console.error(error);
    throw new UserError('format', 'This file could not be read. It may be damaged.', CONVERT);
  }
}

/** Like `for await`, but fails if the next item takes too long or the user cancels. */
async function* withoutStalls<T>(items: AsyncGenerator<T, void, unknown>, signal: AbortSignal): AsyncGenerator<T> {
  try {
    for (;;) {
      let stop = () => {};
      const gaveUp = new Promise<never>((_, reject) => {
        const timer = setTimeout(() => reject(new Error('The decoder stalled')), STALLED_MS);
        const cancelled = () => reject(abortError());
        signal.addEventListener('abort', cancelled);
        stop = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', cancelled);
        };
      });
      const next = await Promise.race([items.next(), gaveUp]).finally(() => stop());
      if (next.done) return;
      yield next.value;
    }
  } finally {
    // Not awaited, because a stalled decoder may never finish closing.
    void items.return().catch(() => {});
  }
}

async function fromTrack(track: InputVideoTrack, close: () => void): Promise<Footage> {
  const { CanvasSink, EncodedPacketSink } = await import('mediabunny');
  const first = await track.getFirstTimestamp();
  const duration = (await track.computeDuration()) - first;
  const packets = new EncodedPacketSink(track);
  const width = Math.min(MAX_WIDTH, await track.getDisplayWidth());
  const sink = new CanvasSink(track, { width, poolSize: 2 });

  /**
   * A picture stored whole can be read without decoding the ones before it, which is many times
   * faster, so use one whenever it is close enough to the time wanted.
   */
  async function* times(from: number, interval: number) {
    let last = -Infinity;
    for (let t = from; t < duration; t += interval) {
      const wanted = first + t;
      const whole = await packets.getKeyPacket(wanted + interval / 2, { metadataOnly: true });
      const time = whole && whole.timestamp >= wanted - interval / 2 && whole.timestamp >= first + from ? whole.timestamp : wanted;
      if (time > last) yield (last = time);
    }
  }

  return {
    duration,
    close,
    async *frames(start, interval, signal, onDamage) {
      let from = start;
      let skip = FIRST_SKIP;
      while (from < duration) {
        let reached = from;
        try {
          for await (const wrapped of withoutStalls(sink.canvasesAtTimestamps(times(from, interval)), signal)) {
            throwIfAborted(signal);
            if (!wrapped) continue;
            reached = Math.max(reached, wrapped.timestamp - first);
            skip = FIRST_SKIP;
            yield { time: Math.max(0, wrapped.timestamp - first), canvas: wrapped.canvas };
          }
          return;
        } catch (error) {
          throwIfAborted(signal);
          console.warn('Skipping a damaged part of the footage', error);
          // Recorders leave damaged parts after a power cut. The rest is still worth checking.
          // Longer jumps each time, so a badly damaged file cannot take for ever.
          const next = reached + skip;
          skip = Math.min(skip * 2, 160);
          onDamage(Math.min(next, duration) - reached);
          from = next;
        }
      }
    },
  };
}

async function fromPlayer(file: File): Promise<Footage | null> {
  const url = URL.createObjectURL(file);
  const { duration, playable, kind } = await probeMedia(file, url);
  if (!playable || kind !== 'video' || duration === null) {
    URL.revokeObjectURL(url);
    return null;
  }
  return {
    duration,
    close: () => URL.revokeObjectURL(url),
    frames: (start, interval, signal) => sampleFrames(url, duration, interval, signal, start),
  };
}
