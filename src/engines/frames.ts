import { UserError, throwIfAborted } from '../lib/errors';

const MAX_WIDTH = 1280;
const SEEK_TIMEOUT_MS = 15_000;

/** Waits for an event, failing on error, cancellation or a stall. */
function once(target: HTMLVideoElement, name: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (finish: () => void) => () => {
      clearTimeout(timer);
      target.removeEventListener(name, onEvent);
      target.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
      finish();
    };
    const failed = () =>
      reject(
        new UserError('video', 'Your browser could not read the pictures in this video.', 'Convert it to MP4 (H.264) or WebM, then open it again.'),
      );
    const onEvent = done(resolve);
    const onError = done(failed);
    const onAbort = done(() => reject(new DOMException('Cancelled', 'AbortError')));
    const timer = setTimeout(onError, SEEK_TIMEOUT_MS);
    target.addEventListener(name, onEvent);
    target.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort);
  });
}

export interface SampledFrame {
  time: number;
  canvas: HTMLCanvasElement;
}

/** Steps through a video, drawing one frame per interval. The same canvas is reused each time. */
export async function* sampleFrames(
  url: string,
  duration: number,
  interval: number,
  signal: AbortSignal,
  start = 0,
): AsyncGenerator<SampledFrame> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const loaded = once(video, 'loadeddata', signal);
  video.src = url;
  try {
    await loaded;
    const scale = Math.min(1, MAX_WIDTH / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    for (let index = 0; start + index * interval < duration; index++) {
      throwIfAborted(signal);
      const time = start + index * interval;
      if (time > 0) {
        const seeked = once(video, 'seeked', signal);
        video.currentTime = time;
        await seeked;
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      yield { time, canvas };
    }
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

/** A small greyscale copy of a frame, for telling whether the picture has changed. */
export function thumbprint(canvas: HTMLCanvasElement | OffscreenCanvas, width = 64, height = 36, average = false): Uint8Array {
  const small = document.createElement('canvas');
  small.width = width;
  small.height = height;
  const context = small.getContext('2d', { willReadFrequently: true })!;
  // Averaging each area evens out camera noise. Without it, only a few of its pixels are used.
  if (average) context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, 0, 0, small.width, small.height);
  return toGrey(context.getImageData(0, 0, small.width, small.height).data);
}

export function toGrey(rgba: Uint8ClampedArray): Uint8Array {
  const grey = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < grey.length; i++) {
    grey[i] = (rgba[i * 4]! * 3 + rgba[i * 4 + 1]! * 6 + rgba[i * 4 + 2]!) / 10;
  }
  return grey;
}

/** True when enough of the picture differs to make reading it again worthwhile. */
export function hasChanged(previous: Uint8Array | null, next: Uint8Array): boolean {
  if (!previous) return true;
  let changed = 0;
  for (let i = 0; i < next.length; i++) if (Math.abs(next[i]! - previous[i]!) > 24) changed++;
  return changed / next.length > 0.01;
}
