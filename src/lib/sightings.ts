import { clock } from './format';
import { overlap, withoutRepeats } from './motion';
import { PERSON, objectName } from './objects';
import type { Box, CctvFile, Sighting } from './types';

/** Longer stretches are split, so a busy scene still gives a picture every few minutes. */
export const LONGEST = 300;

/** Something that has not moved for this long is listed on its own, as staying in one place. */
const SETTLED = 60;
/** The whole picture is checked every minute, so something missed twice in a row has probably gone. */
const FORGET = 150;

export interface Found {
  /** The detector's own name for it, such as "person". */
  label: string;
  score: number;
  box: Box;
}

/**
 * Groups checked pictures into sightings of one type of thing. A sighting is a stretch of time with any
 * of that type in view. It does not follow individuals, so it cannot say whether two sightings are the same.
 */
export class SightingTracker {
  current: Sighting | null = null;
  private readonly fileId: string;
  private readonly gap: number;
  private readonly label: string;

  constructor(fileId: string, interval: number, label = PERSON) {
    this.fileId = fileId;
    this.gap = Math.max(5, interval * 2.5);
    this.label = label;
  }

  /** Returns true when this is the clearest picture of the sighting so far. */
  add(time: number, found: Found[]): boolean {
    if (found.length === 0) return false;
    const confidence = Math.max(...found.map((p) => p.score));
    const { current } = this;
    if (!current || time - current.end > this.gap || time - current.start > LONGEST) {
      const id = `${this.fileId}-${this.label}-${time.toFixed(2)}`;
      this.current = { id, fileId: this.fileId, label: this.label, stayed: false, start: time, end: time, count: found.length, confidence, picture: null };
      return true;
    }
    const best = confidence > current.confidence;
    this.current = {
      ...current,
      end: time,
      count: Math.max(current.count, found.length),
      confidence: Math.max(current.confidence, confidence),
    };
    return best;
  }

  /** Nothing in the picture has changed, so anything in view is still there. */
  still(time: number) {
    if (this.current) this.current = { ...this.current, end: time };
  }
}

/** A place in the picture where an object has been seen. */
interface Spot {
  label: string;
  box: Box;
  first: number;
  last: number;
  /** How many pictures it was found in, not counting ones where it was only assumed to be there still. */
  looks: number;
  sighting: Sighting | null;
}

type Draw = (found: Found[]) => string;

/**
 * Turns everything found in one file into sightings. Each type is grouped separately, so a parked car
 * cannot hide a person arriving. An object that stays put leaves its group and is listed once for as
 * long as it is there, so that others of its type still show up as they come and go.
 */
export class Lookout {
  private readonly groups = new Map<string, SightingTracker>();
  private readonly fileId: string;
  private readonly interval: number;
  private readonly needed: number;
  /** How many pictures each type was found in during its latest sighting. */
  private readonly looks = new Map<string, { id: string; count: number }>();
  private spots: Spot[] = [];
  /** What was in view at the last picture checked. */
  private present: Found[] = [];

  /** An object is listed once it has been found in `needed` pictures. People are listed at once. */
  constructor(fileId: string, interval: number, needed = 1) {
    this.fileId = fileId;
    this.interval = interval;
    this.needed = needed;
  }

  /** Where objects were at the last picture, to look at closely when everything is checked again. */
  get objects(): Box[] {
    return this.present.filter((p) => p.label !== PERSON).map((p) => p.box);
  }

  /** Where to look again in the next picture, because an object there has not been confirmed. */
  doubts: Box[] = [];

  /**
   * Adds what was found in a picture and returns the sightings that changed. `moved` is where the picture
   * changed, or null if all of it was checked. Anything seen elsewhere in the last picture is still there.
   */
  add(time: number, found: Found[], moved: Box[] | null, draw: Draw): Sighting[] {
    const kept = moved ? this.present.filter((p) => p.label !== PERSON && !moved.some((m) => overlap(m, p.box) > 0)) : [];
    this.present = withoutRepeats([...found, ...kept]);
    const changed: Sighting[] = [];
    const moving = this.present.filter((item) => {
      if (item.label === PERSON) return true;
      const spot = this.spotFor(item, time);
      if (found.includes(item)) spot.looks++;
      if (!spot.sighting && spot.looks >= this.needed && time - spot.first >= SETTLED) {
        spot.sighting = {
          id: `${this.fileId}-${item.label}-${spot.first.toFixed(2)}-${spot.box.x.toFixed(3)}-${spot.box.y.toFixed(3)}`,
          fileId: this.fileId, label: item.label, stayed: true, start: spot.first, end: time, count: 1, confidence: item.score, picture: draw([item]),
        };
      }
      if (!spot.sighting) return true;
      spot.sighting = { ...spot.sighting, end: time, confidence: Math.max(spot.sighting.confidence, item.score) };
      changed.push(spot.sighting);
      return false;
    });
    this.spots = this.spots.filter((s) => time - s.last <= FORGET);
    this.doubts = [];
    for (const label of new Set(moving.map((m) => m.label))) {
      const items = moving.filter((m) => m.label === label);
      let group = this.groups.get(label);
      if (!group) this.groups.set(label, (group = new SightingTracker(this.fileId, this.interval, label)));
      if (group.add(time, items)) group.current = { ...group.current!, picture: draw(items) };
      const id = group.current!.id;
      const before = this.looks.get(label);
      const count = (before?.id === id ? before.count : 0) + (items.some((i) => found.includes(i)) ? 1 : 0);
      this.looks.set(label, { id, count });
      if (label === PERSON || count >= this.needed) changed.push(group.current!);
      else this.doubts.push(...items.map((i) => i.box));
    }
    return changed;
  }

  /** Nothing has changed since the last picture. */
  still(time: number, draw: Draw): Sighting[] {
    if (this.present.some((p) => p.label !== PERSON)) return this.add(time, this.present.filter((p) => p.label === PERSON), [], draw);
    if (this.present.length === 0) return [];
    const group = this.groups.get(PERSON)!;
    group.still(time);
    return [group.current!];
  }

  private spotFor({ label, box }: Found, time: number): Spot {
    const alike = (s: Spot) => {
      const shared = overlap(s.box, box);
      return shared / (s.box.width * s.box.height + box.width * box.height - shared);
    };
    const near = this.spots.filter((s) => s.label === label && s.last < time && alike(s) > 0.5).sort((a, b) => alike(b) - alike(a))[0];
    if (near) {
      near.last = time;
      return near;
    }
    const spot: Spot = { label, box, first: time, last: time, looks: 0, sighting: null };
    this.spots.push(spot);
    return spot;
  }
}

/** The date and time shown on the recorder's clock, if the user gave the file's start time. */
export function realTime(file: Pick<CctvFile, 'startedAt'> | undefined, seconds: number): string {
  // Read as UTC throughout, so the user's own time zone never shifts it.
  const start = file?.startedAt ? Date.parse(`${file.startedAt}Z`) : NaN;
  if (Number.isNaN(start)) return '';
  return new Date(start + Math.floor(seconds) * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' });
}

export const sightingTimes = (s: Sighting) =>
  Math.floor(s.end) > Math.floor(s.start) ? `${clock(s.start)} to ${clock(s.end)}` : clock(s.start);

/** "Up to 3 people at once", "Car, up to 2 at once" or "Suitcase, stayed in one place". */
export function whatSeen({ label, count, stayed }: Sighting): string {
  if (label === PERSON) return count === 1 ? '1 person' : `Up to ${count} people at once`;
  if (stayed) return `${objectName(label)}, stayed in one place`;
  return count === 1 ? objectName(label) : `${objectName(label)}, up to ${count} at once`;
}
