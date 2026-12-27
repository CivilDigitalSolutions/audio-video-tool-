import { throwIfAborted } from '../lib/errors';
import { GRID, MotionFinder, closeUps, expand, join, squares, withoutRepeats } from '../lib/motion';
import { cacheEngine, engineBase } from '../lib/models';
import { PERSON } from '../lib/objects';
import { inArea } from '../lib/review';
import { Lookout, type Found } from '../lib/sightings';
import type { Box, CctvSettings, Detection, Sighting } from '../lib/types';
import workerUrl from '../workers/vision.worker.ts?worker&url';
import type { VisionPayload } from '../workers/vision.worker';
import { EngineClient } from './client';
import type { Footage, Picture } from './footage';
import { thumbprint } from './frames';
import { MODEL_FILES, needGraphics } from './video';

/** Scores a find must reach. The high setting finds more and makes more mistakes. */
const SCORE_FROM = { normal: 0.4, high: 0.25 } as const;
/** How many pictures an object must be found in. One is often a mistake, such as a dark coat taken for a bag. */
const LOOKS = { normal: 2, high: 1 } as const;
/** Close-ups are never smaller than this many pixels wide. The detector looks at 448. */
const CLOSE_UP = 400;
/** Looks at the whole picture this often, whether or not anything has moved. */
const RECHECK_SECONDS = 60;
const PICTURE = { width: 640, height: 360 };

/** Each worker uses one processor core, so sharing the parts of a picture between a few is faster. */
const workerCount = () => Math.min(3, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

export class Finder {
  private readonly workers = Array.from({ length: workerCount() }, () => new EngineClient<VisionPayload, Detection[]>(workerUrl));

  static async load(settings: CctvSettings, signal: AbortSignal): Promise<Finder> {
    needGraphics();
    const base = engineBase('vision');
    await cacheEngine('vision', [workerUrl, base + MODEL_FILES.object]);
    const finder = new Finder();
    try {
      const only = { labels: settings.lookFor, scoreFrom: SCORE_FROM[settings.sensitivity] };
      await Promise.all(finder.workers.map((worker) => worker.run({ type: 'load', base, kind: 'object', only }, { signal })));
      return finder;
    } catch (error) {
      finder.dispose();
      throw error;
    }
  }

  /** Looks closely at each part of a picture. */
  async find(canvas: Picture, parts: Box[], signal: AbortSignal): Promise<Found[]> {
    const found: Found[] = [];
    const look = async (part: Box, index: number) => {
      const worker = this.workers[index % this.workers.length]!;
      const frame = await createImageBitmap(
        canvas,
        Math.round(part.x * canvas.width),
        Math.round(part.y * canvas.height),
        Math.max(1, Math.round(part.width * canvas.width)),
        Math.max(1, Math.round(part.height * canvas.height)),
      );
      for (const { label, score, box } of await worker.run({ type: 'detect', frame }, { signal, transfer: [frame] })) {
        found.push({
          label,
          score,
          box: {
            x: part.x + box.x * part.width,
            y: part.y + box.y * part.height,
            width: box.width * part.width,
            height: box.height * part.height,
          },
        });
      }
    };
    await Promise.all(parts.map(look));
    return withoutRepeats(found);
  }

  dispose() {
    for (const worker of this.workers) worker.dispose();
  }
}

/** A small picture of what was found, with a box around each. */
export function snapshot(canvas: Picture, found: Found[]): string {
  const view = expand(found.map((p) => p.box).reduce(join), 0.4, 0.4);
  const out = document.createElement('canvas');
  out.width = PICTURE.width;
  out.height = PICTURE.height;
  const context = out.getContext('2d')!;
  const [w, h] = [view.width * canvas.width, view.height * canvas.height];
  const scale = Math.min(out.width / w, out.height / h);
  const [left, top] = [(out.width - w * scale) / 2, (out.height - h * scale) / 2];
  context.drawImage(canvas, view.x * canvas.width, view.y * canvas.height, w, h, left, top, w * scale, h * scale);
  for (const { box } of found) {
    const at = [
      left + (box.x - view.x) * canvas.width * scale,
      top + (box.y - view.y) * canvas.height * scale,
      box.width * canvas.width * scale,
      box.height * canvas.height * scale,
    ] as const;
    context.lineWidth = 4;
    context.strokeStyle = '#000';
    context.strokeRect(...at);
    context.lineWidth = 2;
    context.strokeStyle = '#ffd54a';
    context.strokeRect(...at);
  }
  return out.toDataURL('image/jpeg', 0.75);
}

/** One whole picture from near the start, for choosing an area on. */
export async function firstPicture(footage: Footage, signal: AbortSignal): Promise<string | null> {
  for await (const { canvas } of footage.frames(0, 1, signal, () => {})) {
    const out = document.createElement('canvas');
    out.width = Math.min(1280, canvas.width);
    out.height = Math.round((canvas.height * out.width) / canvas.width);
    out.getContext('2d')!.drawImage(canvas, 0, 0, out.width, out.height);
    return out.toDataURL('image/jpeg', 0.8);
  }
  return null;
}

export interface ScanHandlers {
  signal: AbortSignal;
  /** Called for every picture, with the time reached. */
  onTime: (time: number) => void;
  /** Called when a sighting starts and whenever it changes. */
  onSighting: (sighting: Sighting) => void;
  onDamage: (seconds: number) => void;
}

/** Finds when the chosen things are in view in one file from a fixed camera. */
export async function scanFootage(
  footage: Footage,
  fileId: string,
  start: number,
  area: Box | null,
  settings: CctvSettings,
  finder: Finder,
  { signal, onTime, onSighting, onDamage }: ScanHandlers,
): Promise<void> {
  const motion = new MotionFinder();
  const lookout = new Lookout(fileId, settings.interval, LOOKS[settings.sensitivity]);
  const objects = settings.lookFor.some((label) => label !== PERSON);
  let lastFull = -Infinity;
  for await (const { time, canvas } of footage.frames(start, settings.interval, signal, onDamage)) {
    throwIfAborted(signal);
    const print = thumbprint(canvas, GRID.width, GRID.height);
    const draw = (found: Found[]) => snapshot(canvas, found);
    // Movement outside the chosen area cannot bring anything into it unseen, so it is not worth checking.
    const areas = motion.compare(print)?.filter((moved) => !area || touches(moved, area)) ?? null;
    const due = time - lastFull >= RECHECK_SECONDS;
    const { doubts } = lookout;
    if (areas === null || areas.length + doubts.length > 0 || due) {
      const least = Math.min(1, CLOSE_UP / canvas.width);
      const parts = areas === null || due ? (area ? [WHOLE, ...closeUps([area], least)] : [WHOLE, ...QUARTERS]) : closeUps([...areas, ...doubts], least);
      if (objects) parts.push(...squares(areas === null || due ? [...(areas ?? []), ...lookout.objects] : [...areas, ...doubts], canvas));
      const found = (await finder.find(canvas, parts, signal)).filter((f) => !area || inArea(f.box, area));
      motion.checked(print);
      if (areas === null || due) lastFull = time;
      lookout.add(time, found, areas === null || due ? null : [...areas, ...doubts], draw).forEach(onSighting);
    } else {
      lookout.still(time, draw).forEach(onSighting);
    }
    onTime(time);
  }
}

const touches = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const WHOLE: Box = { x: 0, y: 0, width: 1, height: 1 };
/** Overlapping, so nobody is lost on a join. */
const QUARTERS: Box[] = [0, 0.45].flatMap((y) => [0, 0.45].map((x) => ({ x, y, width: 0.55, height: 0.55 })));
