import { throwIfAborted } from '../lib/errors';
import { GRID, MotionFinder, closeUps, everywhere, expand, join, overlap, withoutRepeats } from '../lib/motion';
import { cacheEngine, engineBase } from '../lib/models';
import { PERSON } from '../lib/objects';
import { inArea } from '../lib/review';
import { Lookout, type Found } from '../lib/sightings';
import type { Box, CctvSettings, Detection, Sighting } from '../lib/types';
import workerUrl from '../workers/vision.worker.ts?worker&url';
import type { VisionPayload } from '../workers/vision.worker';
import { EngineClient } from './client';
import type { Footage, Picture } from './footage';
import { openDetectors, type ObjectDetector } from './detector';
import { thumbprint } from './frames';
import { PEOPLE_MODEL, needGraphics } from './video';

/** Scores a find must reach. The high setting finds more and makes more mistakes. */
const PEOPLE_FROM = { normal: 0.4, high: 0.25 } as const;
const OBJECTS_FROM = { normal: 0.35, high: 0.2 } as const;
/** How many pictures an object must be found in. One is often a mistake, such as a dark coat taken for a bag. */
const LOOKS = { normal: 2, high: 1 } as const;
/** Looking for objects takes about a second a time, so movement is only looked at this often, in seconds of footage. */
const PACE = 1;
/** The same place is not looked at again for objects within this many seconds, unless there is a doubt. */
const SAME_PLACE = 5;
/** Looks at the whole picture this often, whether or not anything has moved. Distant parts take turns. */
const RECHECK_SECONDS = 60;
const TURNS = 4;
const PICTURE = { width: 640, height: 360 };

/** Each worker uses one processor core, so sharing the parts of a picture between a few is faster. */
const workerCount = () => Math.min(3, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)));

type Worker = EngineClient<VisionPayload, Detection[]> | ObjectDetector;

/** A fast detector that finds people in every picture, and a slower, more accurate one for objects. */
export class Finder {
  readonly workers = workerCount();
  private readonly people: Worker[];
  private readonly objects: Worker[];

  private constructor(people: Worker[], objects: Worker[]) {
    this.people = people;
    this.objects = objects;
  }

  static async load({ lookFor, sensitivity }: CctvSettings, signal: AbortSignal, onDownload: (done: number, total: number) => void): Promise<Finder> {
    const labels = lookFor.filter((label) => label !== PERSON);
    const people = lookFor.includes(PERSON) ? await openPeople(PEOPLE_FROM[sensitivity], signal) : [];
    const finder = new Finder(people, []);
    if (labels.length === 0) return finder;
    try {
      return new Finder(people, await openDetectors({ labels, scoreFrom: OBJECTS_FROM[sensitivity], signal, workers: finder.workers, onProgress: onDownload }));
    } catch (error) {
      finder.dispose();
      throw error;
    }
  }

  findPeople = (canvas: Picture, parts: Box[], signal: AbortSignal) => look(this.people, canvas, parts, signal);
  findObjects = (canvas: Picture, parts: Box[], signal: AbortSignal) => look(this.objects, canvas, parts, signal, true);

  dispose() {
    for (const worker of [...this.people, ...this.objects]) worker.dispose();
  }
}

async function openPeople(scoreFrom: number, signal: AbortSignal): Promise<Worker[]> {
  needGraphics();
  const base = engineBase('vision');
  await cacheEngine('vision', [workerUrl, base + PEOPLE_MODEL]);
  const workers = Array.from({ length: workerCount() }, () => new EngineClient<VisionPayload, Detection[]>(workerUrl));
  try {
    const only = { labels: [PERSON], scoreFrom };
    await Promise.all(workers.map((worker) => worker.run({ type: 'load', base, kind: 'object', only }, { signal })));
    return workers;
  } catch (error) {
    for (const worker of workers) worker.dispose();
    throw error;
  }
}

/** Looks closely at each part of a picture. With `whole`, things cut off by the edge of a part are left out. */
async function look(workers: Worker[], canvas: Picture, parts: Box[], signal: AbortSignal, whole = false): Promise<Found[]> {
  if (workers.length === 0) return [];
  const found: Found[] = [];
  const lookAt = async (part: Box, index: number) => {
    const worker = workers[index % workers.length]!;
    const frame = await createImageBitmap(
      canvas,
      Math.round(part.x * canvas.width),
      Math.round(part.y * canvas.height),
      Math.max(1, Math.round(part.width * canvas.width)),
      Math.max(1, Math.round(part.height * canvas.height)),
    );
    for (const { label, score, box } of await worker.run({ type: 'detect', frame }, { signal, transfer: [frame] })) {
      if (whole && isCutOff(box, part)) continue;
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
  await Promise.all(parts.map(lookAt));
  return withoutRepeats(found);
}

/** A piece of something is often taken for something else. Anything filling most of the part is kept, as it is too big to fit. */
export function isCutOff(box: Box, part: Box): boolean {
  const near = 0.01;
  const cut =
    (box.x < near && part.x > near) ||
    (box.y < near && part.y > near) ||
    (box.x + box.width > 1 - near && part.x + part.width < 1 - near) ||
    (box.y + box.height > 1 - near && part.y + part.height < 1 - near);
  return cut && box.width < 0.6 && box.height < 0.6;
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
  /** Compares one minute with the next, to notice anything left behind or taken while people were in the way. */
  const minutes = new MotionFinder();
  const lookout = new Lookout(fileId, settings.interval, LOOKS[settings.sensitivity]);
  const objects = settings.lookFor.some((label) => label !== PERSON);
  const inside = (boxes: Box[]) => boxes.filter((box) => !area || touches(box, area));
  let turn = 0;
  let lastFull = -Infinity;
  let lastLook = -Infinity;
  /** Movement that has not been looked at for objects yet, latest first. */
  let waiting: { area: Box; time: number }[] = [];
  let looked: { part: Box; time: number }[] = [];
  for await (const { time, canvas } of footage.frames(start, settings.interval, signal, onDamage)) {
    throwIfAborted(signal);
    const print = thumbprint(canvas, GRID.width, GRID.height, true);
    const draw = (found: Found[]) => snapshot(canvas, found);
    // Movement outside the chosen area cannot bring anything into it unseen, so it is not worth checking.
    const moved = motion.compare(print);
    const first = moved === null;
    const areas = inside(moved ?? []);
    const due = time - lastFull >= RECHECK_SECONDS;
    const { doubts } = lookout;
    if (objects) waiting = [...areas.map((moved) => ({ area: moved, time })), ...waiting].slice(0, MOST_LOOKS);
    const { unsettled } = lookout;
    const ready = waiting.length + unsettled.length > 0 && time - lastLook >= PACE;
    const doubtfulPeople = lookout.doubtfulPeople(time);
    if (first || due || ready || areas.length + doubts.length + doubtfulPeople.length > 0) {
      const { near, far } = everywhere(area ?? WHOLE, canvas);
      const people = due ? lookout.people : doubtfulPeople;
      const nearby = closeUps([...areas, ...people], canvas);
      const parts = first ? [...near, ...far] : due ? [...near, ...far.filter((_, i) => i % TURNS === turn % TURNS), ...nearby] : nearby;
      if (due) turn++;
      const found = await finder.findPeople(canvas, parts, signal);
      const since = objects && due ? inside(minutes.compare(print) ?? []).filter((part) => !lookout.explains(part)) : [];
      if (first || due) minutes.checked(print);
      const checked: Box[] = [];
      if (objects) {
        looked = looked.filter((l) => time - l.time < SAME_PLACE);
        const looks = first ? [...near, ...far] : closeUps([...doubts, ...since, ...(due ? lookout.lost(time) : [])], canvas).slice(0, MOST_LOOKS);
        if (first) waiting = [];
        else if (ready) {
          const seen = (part: Box) => [...looks, ...looked.map((l) => l.part)].some((other) => overlap(part, other) > 0.7 * part.width * part.height);
          // Things already found that may have moved come first, even where there was a look moments ago.
          const again = closeUps(unsettled, canvas);
          const others = closeUps([...unsettled, ...waiting.map((w) => w.area)], canvas).slice(again.length).filter((part) => !seen(part));
          const moving = [...again, ...others].slice(0, finder.workers);
          if (moving.length > 0) lastLook = time;
          looks.push(...moving);
          // A long area takes several looks, which may be spread over a few pictures.
          const recent = [...looked, ...looks.map((part) => ({ part, time }))];
          const done = waiting.filter((w) =>
            closeUps([w.area], canvas).every((part) => recent.some((l) => l.time >= w.time && overlap(l.part, part) > 0.7 * part.width * part.height)),
          );
          waiting = waiting.filter((w) => !done.includes(w));
          checked.push(...done.map((w) => w.area), ...unsettled.filter((box) => moving.some((part) => overlap(part, box) > 0.9 * box.width * box.height)));
        }
        if (looks.length > 0) found.push(...(await finder.findObjects(canvas, looks, signal)));
        looked.push(...looks.map((part) => ({ part, time })));
      }
      motion.checked(print);
      if (first || due) lastFull = time;
      const wanted = found.filter((f) => !area || inArea(f.box, area));
      lookout.add(time, wanted, first ? null : [...areas, ...people], draw, first ? null : [...checked, ...doubts]).forEach(onSighting);
    } else {
      lookout.still(time, draw).forEach(onSighting);
    }
    onTime(time);
  }
}

const touches = (a: Box, b: Box) => overlap(a, b) > 0;

const WHOLE: Box = { x: 0, y: 0, width: 1, height: 1 };
/** The most looks for objects in one picture, however much has changed. */
const MOST_LOOKS = 12;
