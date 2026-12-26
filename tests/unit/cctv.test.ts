import { describe, expect, test } from 'vitest';
import { CCTV_NOTICE, cctvCsv, cctvJson, fileState } from '../../src/lib/export/cctv';
import { roughTime } from '../../src/lib/format';
import { GRID, MotionFinder, closeUps, expand, withoutRepeats } from '../../src/lib/motion';
import { NO_FILTER, applyFilter, inArea, inHours, upgrade } from '../../src/lib/review';
import { LONGEST, SightingTracker, realTime, sightingTimes } from '../../src/lib/sightings';
import type { CctvFile, CctvResult } from '../../src/lib/types';

const scene = (...blocks: { x: number; y: number; w: number; h: number; level?: number }[]) => {
  const grid = new Uint8Array(GRID.width * GRID.height).fill(100);
  for (const { x, y, w, h, level = 200 } of blocks) {
    for (let row = y; row < y + h; row++) grid.fill(level, row * GRID.width + x, row * GRID.width + x + w);
  }
  return grid;
};
const box = { x: 0.4, y: 0.4, width: 0.05, height: 0.2 };

describe('movement', () => {
  test('checks the first picture, then only what changes', () => {
    const finder = new MotionFinder();
    expect(finder.compare(scene())).toBeNull();
    finder.checked(scene());
    expect(finder.compare(scene())).toEqual([]);
    const noisy = scene().map((v, i) => v + (i % 3) * 5);
    expect(finder.compare(noisy)).toEqual([]);
    const [found] = finder.compare(scene({ x: 80, y: 40, w: 3, h: 7 }))!;
    expect(found).toEqual({ x: 0.5, y: 40 / 90, width: 3 / 160, height: 7 / 90 });
  });

  test('notices slow changes, because it compares with the last picture checked', () => {
    const finder = new MotionFinder();
    finder.checked(scene());
    let found: unknown[] = [];
    for (let level = 100; level <= 130; level += 5) found = finder.compare(scene({ x: 10, y: 10, w: 5, h: 9, level }))!;
    expect(found).toHaveLength(1);
  });

  test('learns to ignore a clock, but not a person beside it', () => {
    const finder = new MotionFinder();
    finder.checked(scene());
    const clock = (i: number) => ({ x: 5, y: 3, w: 3, h: 3, level: i % 2 ? 200 : 100 });
    for (let i = 0; i < 60; i++) finder.compare(scene(clock(i)));
    expect(finder.compare(scene(clock(1)))).toEqual([]);
    expect(finder.compare(scene(clock(1), { x: 12, y: 4, w: 4, h: 12 }))).toHaveLength(1);
  });

  test('checks every moving area, merging the smallest when there are many', () => {
    const finder = new MotionFinder();
    finder.checked(scene());
    const areas = finder.compare(scene(...[10, 30, 50, 70, 90, 110, 130].map((x) => ({ x, y: 30, w: 4, h: 8 }))))!;
    expect(areas).toHaveLength(4);
    const covered = (x: number) => areas.some((a) => a.x <= x / 160 && a.x + a.width >= (x + 4) / 160);
    expect([10, 30, 50, 70, 90, 110, 130].every(covered)).toBe(true);
  });

  test('close-ups stay inside the picture and cover wide areas in parts', () => {
    expect(expand({ x: 0.95, y: 0, width: 0.05, height: 0.1 }, 0.25, 0.3)).toEqual({ x: 0.7, y: 0, width: 0.3, height: 0.3 });
    expect(closeUps([box, { ...box, x: 0.41 }], 0.3)).toHaveLength(1);
    const wide = closeUps([{ x: 0, y: 0.2, width: 1, height: 0.4 }], 0.3);
    expect(wide).toHaveLength(2);
    expect(wide[0]!.x + wide[0]!.width).toBeGreaterThan(wide[1]!.x);
  });

  test('counts a person found twice only once', () => {
    const found = [{ score: 0.5, box }, { score: 0.9, box: { ...box, x: 0.405 } }, { score: 0.6, box: { ...box, x: 0.6 } }];
    expect(withoutRepeats(found).map((f) => f.score)).toEqual([0.9, 0.6]);
  });
});

describe('sightings', () => {
  const person = (score: number) => ({ score, box });

  test('joins short gaps, splits long ones and keeps the clearest picture', () => {
    const tracker = new SightingTracker('a', 1);
    expect(tracker.add(10, [person(0.5)])).toBe(true);
    expect(tracker.add(12, [person(0.8), person(0.4)])).toBe(true);
    expect(tracker.add(14, [person(0.6)])).toBe(false);
    expect(tracker.add(15, [])).toBe(false);
    expect(tracker.current).toMatchObject({ start: 10, end: 14, people: 2, confidence: 0.8 });
    tracker.add(20, [person(0.5)]);
    expect(tracker.current).toMatchObject({ start: 20, end: 20, people: 1 });
  });

  test('someone standing still stays in view', () => {
    const tracker = new SightingTracker('a', 1);
    tracker.add(10, [person(0.5)]);
    for (let t = 11; t <= 60; t++) tracker.still(t, true);
    tracker.add(61, [person(0.5)]);
    expect(tracker.current).toMatchObject({ start: 10, end: 61 });
    tracker.still(62, false);
    expect(tracker.current!.end).toBe(61);
  });

  test('splits very long sightings', () => {
    const tracker = new SightingTracker('a', 1);
    const starts = new Set<number>();
    for (let t = 0; t <= LONGEST * 2; t++) {
      tracker.add(t, [person(0.5)]);
      starts.add(tracker.current!.start);
    }
    expect([...starts]).toEqual([0, LONGEST + 1]);
  });
});

const file: CctvFile = { id: 'a', name: '=cmd|gate.mp4', size: 1, duration: 7200, startedAt: '2026-03-28T23:30', scannedTo: 7200, finished: true, unreadable: 0, problem: null, area: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 }, modified: '', sha256: 'abc123', scannedWith: 'App 1' };
const result: CctvResult = {
  settings: { interval: 1, sensitivity: 'normal', fingerprints: true },
  files: [file, { ...file, id: 'b', name: 'yard.mp4', finished: false, scannedTo: 60, unreadable: 10, startedAt: '' }],
  sightings: [{ id: 'a-1', fileId: 'a', start: 3600, end: 3605.5, people: 2, confidence: 0.812, picture: 'data:image/jpeg;base64,AAAA', review: { decision: 'relevant', note: '=1+1', who: 'A Reviewer', at: '2026-03-30T10:05:00.000Z' } }],
  scannedAt: '2026-03-30T10:00:00.000Z',
  log: [{ at: '2026-03-30T10:05:00.000Z', who: '', action: 'Decision', detail: '=evil' }],
  reviewer: '',
};
const report = { result, filter: { ...NO_FILTER, from: '18:00' }, total: 5 };

describe('areas and filters', () => {
  const at = (start: number, end = start) => ({ ...result.sightings[0]!, start, end });
  const evening = { startedAt: '2026-01-31T17:00' };

  test('an area counts people who are partly in it, or who fill it', () => {
    const door = { x: 0.5, y: 0.2, width: 0.1, height: 0.3 };
    expect(inArea({ x: 0.52, y: 0.25, width: 0.05, height: 0.2 }, door)).toBe(true);
    expect(inArea({ x: 0.4, y: 0.1, width: 0.4, height: 0.8 }, door)).toBe(true);
    expect(inArea({ x: 0.59, y: 0.25, width: 0.1, height: 0.2 }, door)).toBe(false);
    expect(inArea({ x: 0.1, y: 0.2, width: 0.1, height: 0.3 }, door)).toBe(false);
  });

  test('filters by the recorder clock, including past midnight', () => {
    expect(inHours(at(1800), evening, '18:00', '06:00')).toBe(false);
    expect(inHours(at(1800, 3700), evening, '18:00', '06:00')).toBe(true);
    expect(inHours(at(8 * 3600), evening, '18:00', '06:00')).toBe(true);
    expect(inHours(at(13 * 3600), evening, '18:00', '06:00')).toBe(false);
    expect(inHours(at(3 * 3600), evening, '', '18:00')).toBe(false);
    expect(inHours(at(0), { startedAt: '' }, '18:00', '')).toBeNull();
  });

  test('says how many sightings a time filter hides for want of a start time', () => {
    const files = [file, { ...file, id: 'b', startedAt: '' }];
    const sightings = [at(3600), { ...at(5), fileId: 'b' }];
    expect(applyFilter(sightings, files, NO_FILTER)).toMatchObject({ shown: sightings, unknownTime: 0 });
    expect(applyFilter(sightings, files, { ...NO_FILTER, from: '00:00', to: '01:00' })).toEqual({ shown: [sightings[0]], unknownTime: 1 });
    expect(applyFilter(sightings, files, { ...NO_FILTER, decision: 'open' }).shown).toEqual([]);
  });

  test('opens scans saved before reviews existed', () => {
    const old = JSON.parse(JSON.stringify(result));
    delete old.log;
    delete old.files[0].area;
    expect(upgrade(old)).toMatchObject({ log: [], reviewer: '' });
    expect(upgrade(old).files[0]!.area).toBeNull();
  });
});

describe('recorder times and exports', () => {
  test('works out the recorder time, whatever time zone the computer is in', () => {
    // The clocks go forward this night. The recorder time is still simply the start plus one hour.
    expect(realTime(file, 3600)).toBe('29 Mar 2026, 00:30:00');
    expect(realTime({ startedAt: '' }, 5)).toBe('');
    expect(realTime({ startedAt: 'nonsense' }, 5)).toBe('');
    expect(sightingTimes(result.sightings[0]!)).toBe('1:00:00 to 1:00:05');
    expect([roughTime(20), roughTime(61), roughTime(5400)]).toEqual(['under a minute', 'about 1 minute', 'about 1.5 hours']);
  });

  test('says how much of each file was checked', () => {
    expect(fileState(file)).toBe('Scanned.');
    expect(fileState(result.files[1]!)).toBe('Scanned up to 1:00 of 2:00:00. 10 seconds could not be read.');
  });

  test('CSV and JSON carry the limits, disarm formulas and leave out pictures', () => {
    const csv = cctvCsv(report);
    expect(csv).toContain("'=cmd|gate.mp4,1:00:00,1:00:05,3600,3605.5,\"29 Mar 2026, 00:30:00\",2,0.81");
    expect(csv).toContain('does not prove that nobody was there');
    expect(csv).not.toContain('base64');
    expect(csv).toContain("Relevant,'=1+1,A Reviewer");
    expect(csv).toContain('1 of 5. Filtered by: recorder time 18:00 to 24:00');
    expect(csv).toContain('SHA-256: abc123');
    expect(csv).toContain('10% from left, 20% from top, 30% wide, 40% high');
    expect(csv).toContain('not protected against deliberate tampering');
    const json = JSON.parse(cctvJson(report));
    expect(json.notice).toContain(CCTV_NOTICE);
    expect(json.log).toHaveLength(1);
    expect(json.sightings[0]).not.toHaveProperty('picture');
    expect(json.sightings[0].people).toBe(2);
  });
});
