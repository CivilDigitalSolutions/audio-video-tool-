import { clock } from './format';
import type { Box, CctvFile, Sighting } from './types';

/** Longer stretches are split, so a busy scene still gives a picture every few minutes. */
export const LONGEST = 300;

export interface Person {
  score: number;
  box: Box;
}

/**
 * Groups checked pictures into sightings. A sighting is a stretch of time with anyone at all in
 * view. It does not follow individuals, so it cannot say whether two sightings are the same person.
 */
export class SightingTracker {
  current: Sighting | null = null;
  private readonly fileId: string;
  private readonly gap: number;

  constructor(fileId: string, interval: number) {
    this.fileId = fileId;
    this.gap = Math.max(5, interval * 2.5);
  }

  /** Returns true when this is the clearest picture of the sighting so far. */
  add(time: number, people: Person[]): boolean {
    if (people.length === 0) return false;
    const confidence = Math.max(...people.map((p) => p.score));
    const { current } = this;
    if (!current || time - current.end > this.gap || time - current.start > LONGEST) {
      const id = `${this.fileId}-${time.toFixed(2)}`;
      this.current = { id, fileId: this.fileId, start: time, end: time, people: people.length, confidence, picture: null };
      return true;
    }
    const best = confidence > current.confidence;
    this.current = {
      ...current,
      end: time,
      people: Math.max(current.people, people.length),
      confidence: Math.max(current.confidence, confidence),
    };
    return best;
  }

  /** Nothing in the picture has changed, so anyone in view is still there. */
  still(time: number, occupied: boolean) {
    if (occupied && this.current) this.current = { ...this.current, end: time };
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

export const peopleSeen = (s: Sighting) => (s.people === 1 ? '1 person' : `Up to ${s.people} people at once`);
