import type { Box } from './types';

export const GRID = { width: 160, height: 90 };
/**
 * Brightness difference, out of 255, that counts as a change. It depends on how noisy the camera is, so
 * that people in the dark, who differ little from what is behind them, are noticed on a clean picture.
 */
const LEAST_CHANGE = 7;
const MOST_CHANGE = 18;
const MIN_CELLS = 2;
const MAX_AREAS = 4;
/** A clock in the picture changes in the same place nearly all the time. People do not. */
const RESTLESS = 0.4;
const LEARNING_SAMPLES = 20;

/** Finds which parts of a fixed camera's picture have changed, using a small greyscale copy. */
export class MotionFinder {
  private reference: Uint8Array | null = null;
  private previous: Uint8Array | null = null;
  private readonly restless = new Float32Array(GRID.width * GRID.height);
  private samples = 0;
  private clock: Uint8Array | null = null;
  private change = MOST_CHANGE;

  /** Areas that differ from the last picture that was checked, largest first. Null means check everything. */
  compare(next: Uint8Array): Box[] | null {
    if (this.previous) {
      this.learnNoise(next, this.previous);
      this.samples++;
      const weight = Math.max(1 / this.samples, 1 / 300);
      for (let i = 0; i < next.length; i++) {
        const changed = Math.abs(next[i]! - this.previous[i]!) > this.change ? 1 : 0;
        this.restless[i]! += (changed - this.restless[i]!) * weight;
      }
    }
    this.previous = next;
    if (!this.reference) return null;
    if (this.samples >= LEARNING_SAMPLES && (!this.clock || this.samples % 50 === 0)) this.findClock();
    const changed = new Uint8Array(next.length);
    for (let i = 0; i < next.length; i++) if (Math.abs(next[i]! - this.reference[i]!) > this.change) changed[i] = 1;
    return this.areas(changed);
  }

  /** Call once a picture has been checked for people, so only later changes count. */
  checked(picture: Uint8Array) {
    this.reference = picture;
  }

  /** Most of a fixed camera's picture is the same from one moment to the next, so what differs there is noise. */
  private learnNoise(next: Uint8Array, previous: Uint8Array) {
    const counts = new Uint32Array(256);
    for (let i = 0; i < next.length; i++) counts[Math.abs(next[i]! - previous[i]!)]!++;
    let typical = 0;
    for (let seen = counts[0]!; seen < next.length * 0.8; seen += counts[typical]!) typical++;
    const wanted = Math.min(MOST_CHANGE, Math.max(LEAST_CHANGE, 4 * typical + 3));
    this.change += (wanted - this.change) * 0.3;
  }

  /** Marks the restless cells and a little either side, because a clock's other digits change less often. */
  private findClock() {
    this.clock = new Uint8Array(this.restless.length);
    this.restless.forEach((rate, cell) => {
      if (rate <= RESTLESS) return;
      const x = cell % GRID.width;
      this.clock!.fill(1, cell - Math.min(x, 4), cell + Math.min(GRID.width - x, 5));
    });
  }

  private areas(changed: Uint8Array): Box[] {
    const { width, height } = GRID;
    const found: { cells: number; box: Box }[] = [];
    for (let start = 0; start < changed.length; start++) {
      if (changed[start] !== 1) continue;
      changed[start] = 2;
      const queue = [start];
      let cells = 0;
      let restless = 0;
      let [left, right, top, bottom] = [width, 0, height, 0];
      while (queue.length > 0) {
        const cell = queue.pop()!;
        const x = cell % width;
        const y = (cell - x) / width;
        cells++;
        if (this.clock?.[cell]) restless++;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        // Reaching two cells joins up the parts of one person.
        for (let ny = Math.max(0, y - 2); ny <= Math.min(height - 1, y + 2); ny++) {
          for (let nx = Math.max(0, x - 2); nx <= Math.min(width - 1, x + 2); nx++) {
            const neighbour = ny * width + nx;
            if (changed[neighbour] !== 1) continue;
            changed[neighbour] = 2;
            queue.push(neighbour);
          }
        }
      }
      if (cells < MIN_CELLS || restless / cells > 0.5) continue;
      const box = { x: left / width, y: top / height, width: (right - left + 1) / width, height: (bottom - top + 1) / height };
      found.push({ cells, box });
    }
    found.sort((a, b) => b.cells - a.cells);
    const boxes = found.map(({ box }) => box);
    // The rest are merged, not dropped, so no movement goes unchecked.
    return boxes.length <= MAX_AREAS ? boxes : [...boxes.slice(0, MAX_AREAS - 1), boxes.slice(MAX_AREAS - 1).reduce(join)];
  }
}

export function join(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** Grows a box by `margin` of its size, and to at least `least` of the frame, keeping it inside the frame. */
export function expand(box: Box, margin: number, least: number): Box {
  const width = Math.min(1, Math.max(least, box.width * (1 + 2 * margin)));
  const height = Math.min(1, Math.max(least, box.height * (1 + 2 * margin)));
  const fit = (centre: number, size: number) => Math.min(1 - size, Math.max(0, centre - size / 2));
  return { x: fit(box.x + box.width / 2, width), y: fit(box.y + box.height / 2, height), width, height };
}

export const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Close-ups are never smaller than this many pixels. The detectors look at about 400. */
const SMALLEST = 224;

/** Overlapping squares of `side` pixels that cover a box. */
export function tiles(box: Box, side: number, frame: { width: number; height: number }): Box[] {
  const [width, height] = [Math.min(1, side / frame.width), Math.min(1, side / frame.height)];
  const along = (start: number, length: number, size: number) => {
    const first = Math.min(1 - size, Math.max(0, start));
    const last = Math.min(1 - size, Math.max(0, start + length - size));
    if (length <= size) return [Math.min(1 - size, Math.max(0, start + (length - size) / 2))];
    const steps = Math.ceil((last - first) / (size * 0.75));
    return Array.from({ length: steps + 1 }, (_, i) => first + ((last - first) * i) / Math.max(1, steps));
  };
  return along(box.y, box.height, height).flatMap((y) => along(box.x, box.width, width).map((x) => ({ x, y, width, height })));
}

/**
 * Square looks at each area. The detectors squash every picture into a square, so a wide close-up makes
 * people and objects too thin to recognise. Long areas are covered by several squares. Areas that nearly
 * cover each other are looked at once.
 */
export function closeUps(areas: Box[], frame: { width: number; height: number }): Box[] {
  const kept: Box[] = [];
  for (const area of areas) {
    const [w, h] = [area.width * frame.width, area.height * frame.height];
    const side = Math.min(frame.width, frame.height, Math.max(SMALLEST, 1.5 * Math.min(w, h), Math.max(w, h) / 2.5));
    for (const part of tiles(expand(area, 0.1, 0), side, frame)) {
      if (!kept.some((other) => overlap(part, other) > 0.8 * part.width * part.height)) kept.push(part);
    }
  }
  return kept;
}

/** Looks that cover a whole area at two scales, so that near and far things are both found. */
export function everywhere(area: Box, frame: { width: number; height: number }): { near: Box[]; far: Box[] } {
  const side = Math.max(SMALLEST, Math.min(area.width * frame.width, area.height * frame.height));
  return { near: tiles(area, side, frame), far: side > 1.5 * SMALLEST ? tiles(area, Math.max(SMALLEST, side * 0.55), frame) : [] };
}

/** The same thing is often found in the whole picture and again in a close-up. Keeps the surer one. */
export function withoutRepeats<T extends { label: string; score: number; box: Box }>(found: T[]): T[] {
  const kept: T[] = [];
  for (const item of [...found].sort((a, b) => b.score - a.score)) {
    const area = item.box.width * item.box.height;
    const repeat = kept.some(({ label, box }) => label === item.label && overlap(item.box, box) > 0.55 * Math.min(area, box.width * box.height));
    if (!repeat) kept.push(item);
  }
  return kept;
}
