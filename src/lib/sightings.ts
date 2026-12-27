import { clock } from './format';
import { expand, overlap, withoutRepeats } from './motion';
import { PERSON, objectName } from './objects';
import type { Box, CctvFile, Sighting } from './types';

/** Longer stretches are split, so a busy scene still gives a picture every few minutes. */
export const LONGEST = 300;

/** Something that has not moved for this long is listed on its own, as staying in one place. */
const SETTLED = 60;
/** The whole picture is checked every minute, so something missed twice in a row has probably gone. */
const FORGET = 150;
/** Someone who has not moved is assumed to be there still for this many seconds, then looked for again. */
const ASSUMED = 10;
/** A person scoring at least this is listed at once. Anything less must be found twice, as bollards and bins can score 0.45. */
const CLEARLY_A_PERSON = 0.6;

export interface Found {
  /** The detector's own name for it, such as "person". */
  label: string;
  score: number;
  box: Box;
}

interface Present extends Found {
  /** False for a person who might be a mistake. */
  sure: boolean;
  /** When it was last found, rather than assumed to be there still. */
  at: number;
  /** True for an object where something has moved since, so it may have moved too. */
  unsettled: boolean;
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
    // Objects are looked at less often than people.
    this.gap = Math.max(label === PERSON ? 5 : 10, interval * 2.5);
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
  private present: Present[] = [];

  /** An object is listed once it has been found in `needed` pictures. People who are clear are listed at once. */
  constructor(fileId: string, interval: number, needed = 1) {
    this.fileId = fileId;
    this.interval = interval;
    this.needed = needed;
  }

  /** Where people were at the last picture, to check whether they are still there. */
  get people(): Box[] {
    return this.present.filter((p) => p.label === PERSON).map((p) => p.box);
  }

  /** Whether an object already listed explains most of an area. */
  explains(area: Box): boolean {
    return this.present.some((p) => p.label !== PERSON && overlap(p.box, area) > 0.5 * area.width * area.height);
  }

  /** Objects where something has moved since they were last looked at. */
  get unsettled(): Box[] {
    return this.present.filter((p) => p.unsettled).map((p) => p.box);
  }

  /** Where objects were until something passed in front of them, to check whether they are still there. */
  lost(time: number): Box[] {
    return this.spots.filter((s) => s.looks > 1 && s.last < time && time - s.last <= FORGET).map((s) => s.box);
  }

  /** Where to look again in the next picture, because an object there has not been confirmed. */
  doubts: Box[] = [];
  /** The same, for people, and for anyone not actually seen for a while. */
  doubtfulPeople(time: number): Box[] {
    return this.present.filter((p) => !p.sure || (p.label === PERSON && time - p.at >= ASSUMED)).map((p) => p.box);
  }

  /**
   * Adds what was found in a picture and returns the sightings that changed. `moved` is where the picture
   * changed, or null if all of it was checked. Anything seen elsewhere in the last picture is still there.
   * Movement is not always checked for objects at once, so `checked` is where it was. Others are kept until then.
   */
  add(time: number, found: Found[], moved: Box[] | null, draw: Draw, checked = moved): Sighting[] {
    const within = (areas: Box[], { box }: Found) => areas.some((area) => overlap(area, box) > 0);
    const kept = this.present
      .filter((p) => moved && checked && !within(p.label === PERSON ? moved : checked, p))
      .map((p) => ({ ...p, unsettled: p.label !== PERSON && (p.unsettled || within(moved!, p)) }));
    const before = this.present.filter((p) => p.label === PERSON).map((p) => expand(p.box, 1, 0));
    const sure = ({ label, score, box }: Found) =>
      label !== PERSON || this.needed === 1 || score >= CLEARLY_A_PERSON || before.some((b) => overlap(b, box) > 0);
    this.present = withoutRepeats([...found.map((f) => ({ ...f, sure: sure(f), at: time, unsettled: false })), ...kept]);
    const seen = new Set<Found>(this.present.filter((p) => !kept.includes(p)));
    const changed: Sighting[] = [];
    const moving = this.present.filter((item) => {
      if (item.label === PERSON) return true;
      const spot = this.spotFor(item, time);
      if (seen.has(item)) spot.looks++;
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
      // One that has moved on is not counted a second time where it used to be.
      const settled = items.filter((i) => !i.unsettled);
      const shown = settled.length > 0 ? settled : items;
      if (group.add(time, shown)) group.current = { ...group.current!, picture: draw(shown) };
      const id = group.current!.id;
      const before = this.looks.get(label);
      const count = (before?.id === id ? before.count : 0) + (items.some((i) => seen.has(i) && i.sure) ? 1 : 0);
      this.looks.set(label, { id, count });
      if (count >= (label === PERSON ? 1 : this.needed)) changed.push(group.current!);
      else if (label !== PERSON) this.doubts.push(...items.map((i) => i.box));
    }
    return changed;
  }

  /** Nothing has changed since the last picture. */
  still(time: number, draw: Draw): Sighting[] {
    if (this.present.some((p) => p.label !== PERSON)) return this.add(time, [], [], draw);
    if (this.present.length === 0) return [];
    const group = this.groups.get(PERSON)!;
    group.still(time);
    return this.looks.get(PERSON)!.count > 0 ? [group.current!] : [];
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
