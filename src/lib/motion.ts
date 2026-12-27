import type { Box } from './types';

export const GRID = { width: 160, height: 90 };
/** Brightness difference, out of 255, that counts as a change. Camera noise stays below it. */
const CHANGE = 18;
const MIN_CELLS = 3;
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

  /** Areas that differ from the last picture that was checked, largest first. Null means check everything. */
  compare(next: Uint8Array): Box[] | null {
    if (this.previous) {
      this.samples++;
      const weight = Math.max(1 / this.samples, 1 / 300);
      for (let i = 0; i < next.length; i++) {
        const changed = Math.abs(next[i]! - this.previous[i]!) > CHANGE ? 1 : 0;
        this.restless[i]! += (changed - this.restless[i]!) * weight;
      }
    }
    this.previous = next;
    if (!this.reference) return null;
    if (this.samples >= LEARNING_SAMPLES && (!this.clock || this.samples % 50 === 0)) this.findClock();
    const changed = new Uint8Array(next.length);
    for (let i = 0; i < next.length; i++) if (Math.abs(next[i]! - this.reference[i]!) > CHANGE) changed[i] = 1;
    return this.areas(changed);
  }

  /** Call once a picture has been checked for people, so only later changes count. */
  checked(picture: Uint8Array) {
    this.reference = picture;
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

/** Close-ups for objects are never smaller than this many pixels. The detector looks at 448. */
const SQUARE = 224;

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

/** Areas to look at closely. Areas that nearly cover each other are looked at once. */
export function closeUps(areas: Box[], least: number): Box[] {
  const kept: Box[] = [];
  for (const area of areas) {
    const wide = expand(area, 0.25, least);
    const parts = wide.width > 0.6 ? [{ ...wide, width: wide.width * 0.55 }, { ...wide, x: wide.x + wide.width * 0.45, width: wide.width * 0.55 }] : [wide];
    for (const part of parts) {
      if (!kept.some((other) => overlap(part, other) > 0.8 * part.width * part.height)) kept.push(part);
    }
  }
  return kept;
}

/**
 * Tight square looks at small areas, for objects. The detector squashes every picture into a square, so
 * wide close-ups distort objects and leave small ones too small. Sizes are in pixels.
 */
export function squares(areas: Box[], frame: { width: number; height: number }): Box[] {
  const kept: Box[] = [];
  for (const area of areas) {
    const side = Math.max(SQUARE, 1.5 * Math.max(area.width * frame.width, area.height * frame.height));
    if (side > Math.min(frame.width, frame.height)) continue;
    const [width, height] = [side / frame.width, side / frame.height];
    const part = {
      x: Math.min(1 - width, Math.max(0, area.x + (area.width - width) / 2)),
      y: Math.min(1 - height, Math.max(0, area.y + (area.height - height) / 2)),
      width,
      height,
    };
    if (!kept.some((other) => overlap(part, other) > 0.8 * width * height)) kept.push(part);
  }
  return kept;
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
