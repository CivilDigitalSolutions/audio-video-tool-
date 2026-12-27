import { describe, expect, test } from 'vitest';
import { CCTV_NOTICE, cctvCsv, cctvJson, fileState } from '../../src/lib/export/cctv';
import { roughTime } from '../../src/lib/format';
import { isCutOff } from '../../src/engines/cctv';
import { GRID, MotionFinder, closeUps, everywhere, expand, withoutRepeats } from '../../src/lib/motion';
import { NO_FILTER, applyFilter, describeFilter, inArea, inHours, upgrade } from '../../src/lib/review';
import { OBJECT_GROUPS, objectNames, soughtAfter } from '../../src/lib/objects';
import { LONGEST, Lookout, SightingTracker, realTime, sightingTimes, whatSeen } from '../../src/lib/sightings';
import type { Box, Sighting, CctvFile, CctvResult } from '../../src/lib/types';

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

  const frame = { width: 1280, height: 720 };
  const covers = (parts: Box[], x: number, y: number) => parts.some((p) => p.x <= x && x <= p.x + p.width && p.y <= y && y <= p.y + p.height);

  test('expands a box but keeps it inside the picture', () => {
    expect(expand({ x: 0.95, y: 0, width: 0.05, height: 0.1 }, 0.25, 0.3)).toEqual({ x: 0.7, y: 0, width: 0.3, height: 0.3 });
  });

  test('close-ups are square, inside the picture, and cover long areas in parts', () => {
    const small = closeUps([{ x: 0.98, y: 0.98, width: 0.02, height: 0.02 }], frame);
    expect(small).toHaveLength(1);
    const long = closeUps([{ x: 0, y: 0.4, width: 1, height: 0.15 }], frame);
    expect(long.length).toBeGreaterThan(2);
    for (const x of [0.01, 0.2, 0.4, 0.6, 0.8, 0.99]) expect(covers(long, x, 0.47)).toBe(true);
    for (const p of [...small, ...long, ...Object.values(everywhere({ x: 0, y: 0, width: 1, height: 1 }, frame)).flat()]) {
      expect(p.width * 1280).toBeCloseTo(p.height * 720);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + p.width).toBeLessThanOrEqual(1.0001);
      expect(p.y + p.height).toBeLessThanOrEqual(1.0001);
    }
    expect(closeUps([box, { ...box, x: box.x + 0.005 }], frame)).toHaveLength(1);
  });

  test('looks everywhere, even in portrait', () => {
    for (const size of [frame, { width: 720, height: 1280 }, { width: 352, height: 288 }]) {
      for (const parts of Object.values(everywhere({ x: 0, y: 0, width: 1, height: 1 }, size))) if (parts.length > 0) for (let x = 0; x <= 1; x += 0.05) for (let y = 0; y <= 1; y += 0.05) expect(covers(parts, x, y)).toBe(true);
    }
  });

  test('counts a person found twice only once', () => {
    const found = [{ label: 'person', score: 0.5, box }, { label: 'person', score: 0.9, box: { ...box, x: 0.405 } }, { label: 'person', score: 0.6, box: { ...box, x: 0.6 } }];
    expect(withoutRepeats(found).map((f) => f.score)).toEqual([0.9, 0.6]);
    expect(withoutRepeats([found[0]!, { label: 'backpack', score: 0.4, box }])).toHaveLength(2);
  });
});

describe('sightings', () => {
  const person = (score: number) => ({ label: 'person', score, box });

  test('joins short gaps, splits long ones and keeps the clearest picture', () => {
    const tracker = new SightingTracker('a', 1);
    expect(tracker.add(10, [person(0.5)])).toBe(true);
    expect(tracker.add(12, [person(0.8), person(0.4)])).toBe(true);
    expect(tracker.add(14, [person(0.6)])).toBe(false);
    expect(tracker.add(15, [])).toBe(false);
    expect(tracker.current).toMatchObject({ start: 10, end: 14, count: 2, confidence: 0.8 });
    tracker.add(20, [person(0.5)]);
    expect(tracker.current).toMatchObject({ start: 20, end: 20, count: 1 });
  });

  test('someone standing still stays in view', () => {
    const tracker = new SightingTracker('a', 1);
    tracker.add(10, [person(0.5)]);
    for (let t = 11; t <= 60; t++) tracker.still(t);
    tracker.add(61, [person(0.5)]);
    expect(tracker.current).toMatchObject({ start: 10, end: 61 });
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
  settings: { lookFor: ['person', 'car'], interval: 1, sensitivity: 'normal', fingerprints: true },
  files: [file, { ...file, id: 'b', name: 'yard.mp4', finished: false, scannedTo: 60, unreadable: 10, startedAt: '' }],
  sightings: [{ id: 'a-1', fileId: 'a', start: 3600, end: 3605.5, label: 'person', stayed: false, count: 2, confidence: 0.812, picture: 'data:image/jpeg;base64,AAAA', review: { decision: 'relevant', note: '=1+1', who: 'A Reviewer', at: '2026-03-30T10:05:00.000Z' } }],
  scannedAt: '2026-03-30T10:00:00.000Z',
  log: [{ at: '2026-03-30T10:05:00.000Z', who: '', action: 'Decision', detail: '=evil' }],
  reviewer: '',
};
const report = { result, filter: { ...NO_FILTER, from: '18:00' }, total: 5 };

describe('looking for objects', () => {
  const thing = (label: string, x = 0.1) => ({ label, score: 0.7, box: { x, y: 0.4, width: 0.1, height: 0.2 } });
  const draw = () => 'picture';
  /** Runs a scan and returns the final sightings. */
  const watch = (steps: (lookout: Lookout, time: number) => Sighting[], until: number) => {
    const lookout = new Lookout('a', 1);
    const all = new Map<string, Sighting>();
    for (let t = 0; t <= until; t++) for (const s of steps(lookout, t)) all.set(s.id, s);
    return [...all.values()].map(({ label, stayed, start, end, count }) => ({ label, stayed, start, end, count }));
  };

  test('an object left behind is listed once for as long as it stays', () => {
    const seen = watch((lookout, t) => {
      if (t === 10) return lookout.add(t, [thing('suitcase')], [thing('suitcase').box], draw);
      if (t === 900) return lookout.add(t, [], [thing('suitcase').box], draw);
      // Someone else moving elsewhere must not end it.
      if (t % 7 === 0) return lookout.add(t, [thing('person', 0.7)], [thing('person', 0.7).box], draw);
      return lookout.still(t, draw);
    }, 1000).filter((s) => s.label === 'suitcase');
    expect(seen).toContainEqual({ label: 'suitcase', stayed: true, start: 10, end: 899, count: 1 });
    expect(seen).toHaveLength(2);
  });

  test('a parked car hides neither a person nor another car arriving', () => {
    const seen = watch((lookout, t) => {
      const parked = thing('car');
      if (t >= 500 && t <= 505) return lookout.add(t, [parked, thing('car', 0.5 + (t - 500) * 0.06), thing('person', 0.3)], null, draw);
      return lookout.add(t, [parked], null, draw);
    }, 600);
    expect(seen).toContainEqual({ label: 'car', stayed: true, start: 0, end: 600, count: 1 });
    expect(seen).toContainEqual({ label: 'car', stayed: false, start: 500, end: 505, count: 1 });
    expect(seen).toContainEqual({ label: 'person', stayed: false, start: 500, end: 505, count: 1 });
  });

  test('something missed for a moment has not left', () => {
    const seen = watch((lookout, t) => lookout.add(t, t >= 200 && t < 300 ? [] : [thing('chair')], null, draw), 400);
    expect(seen.filter((s) => s.stayed)).toEqual([{ label: 'chair', stayed: true, start: 0, end: 400, count: 1 }]);
  });

  test('an object seen in one picture only is not listed until it is confirmed', () => {
    const thing = (label: string) => ({ label, score: label === 'person' ? 0.9 : 0.4, box: { x: 0.1, y: 0.4, width: 0.1, height: 0.2 } });
    const lookout = new Lookout('a', 1, 2);
    expect(lookout.add(0, [thing('backpack'), thing('person')], null, draw).map((s) => s.label)).toEqual(['person']);
    expect(lookout.doubts).toEqual([thing('backpack').box]);
    // Looked at again and not found, so it is forgotten.
    expect(lookout.add(1, [], lookout.doubts, draw)).toEqual([]);
    expect(lookout.doubts).toEqual([]);
    lookout.add(20, [thing('backpack')], null, draw);
    expect(lookout.add(21, [thing('backpack')], lookout.doubts, draw)).toMatchObject([{ label: 'backpack', start: 20, end: 21 }]);
    expect(lookout.doubts).toEqual([]);
    expect(lookout.still(22, draw)).toMatchObject([{ end: 22 }]);
  });

  test('a parked car is not looked at again because another car is in doubt', () => {
    const lookout = new Lookout('a', 1, 2);
    const [parked, passing] = [thing('car'), { ...thing('car', 0.6), score: 0.4 }];
    for (let t = 0; t <= 100; t++) lookout.add(t, [parked], null, draw);
    lookout.add(101, [parked, passing], null, draw);
    expect(lookout.doubts).toEqual([passing.box]);
    lookout.add(102, [], lookout.doubts, draw);
    expect(lookout.doubts).toEqual([]);
  });

  test('someone standing still stays in view while others move', () => {
    const lookout = new Lookout('a', 1);
    const [still, walker] = [thing('person', 0.1), thing('person', 0.7)];
    lookout.add(0, [still, walker], null, draw);
    for (let t = 1; t <= 30; t++) lookout.add(t, [walker], [walker.box], draw);
    expect(lookout.add(31, [], [walker.box], draw)).toMatchObject([{ start: 0, end: 31, count: 2 }]);
    expect(lookout.people).toEqual([still.box]);
    expect(lookout.add(32, [], [still.box], draw)).toEqual([]);
  });

  test('a weak find of a person must be confirmed by a second look', () => {
    const weak = { ...thing('person'), score: 0.45 };
    const lookout = new Lookout('a', 1, 2);
    expect(lookout.add(0, [weak], null, draw)).toEqual([]);
    expect(lookout.doubtfulPeople(1)).toEqual([weak.box]);
    expect(lookout.add(1, [], [weak.box], draw)).toEqual([]);
    expect(lookout.people).toEqual([]);
    lookout.add(30, [weak], null, draw);
    expect(lookout.add(31, [weak], [weak.box], draw)).toMatchObject([{ start: 30, end: 31 }]);
    expect(lookout.doubtfulPeople(32)).toEqual([]);
    expect(lookout.doubtfulPeople(41)).toEqual([weak.box]);
  });

  test('an object is kept until the place where something moved has been looked at', () => {
    const cat = thing('cat');
    const lookout = new Lookout('a', 1);
    lookout.add(0, [cat], null, draw);
    expect(lookout.add(1, [], [cat.box], draw, [])).toMatchObject([{ label: 'cat', end: 1 }]);
    expect(lookout.unsettled).toEqual([cat.box]);
    // It turns up elsewhere before its old place has been checked, and is still counted once.
    expect(lookout.add(2, [thing('cat', 0.7)], [], draw, [])).toMatchObject([{ end: 2, count: 1 }]);
    expect(lookout.add(3, [], [], draw, [cat.box])).toMatchObject([{ end: 3, count: 1 }]);
    expect(lookout.unsettled).toEqual([]);
  });

  test('leaves out pieces of things cut off by the edge of a close-up', () => {
    const part = { x: 0.3, y: 0, width: 0.3, height: 0.5 };
    expect(isCutOff({ x: 0, y: 0.4, width: 0.2, height: 0.2 }, part)).toBe(true);
    expect(isCutOff({ x: 0.4, y: 0, width: 0.2, height: 0.2 }, part)).toBe(false); // the edge of the whole picture
    expect(isCutOff({ x: 0.4, y: 0.4, width: 0.2, height: 0.2 }, part)).toBe(false);
    expect(isCutOff({ x: 0, y: 0.4, width: 0.9, height: 0.2 }, part)).toBe(false);
  });

  test('names all 80 types the detector knows, once each', () => {
    const ids = OBJECT_GROUPS.flatMap((g) => g.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(80);
    expect(ids).toHaveLength(80);
    expect(objectNames(['banana', 'person'])).toBe('People, Banana');
    expect(['person', 'banana', 'person,banana'].map((s) => soughtAfter(s.split(',')))).toEqual(['people', 'objects', 'people and objects']);
    expect(whatSeen({ ...result.sightings[0]!, label: 'car', count: 3 })).toBe('Car, up to 3 at once');
  });
});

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

  test('filters by type', () => {
    const sightings = [at(5), { ...at(9), label: 'car' }];
    expect(applyFilter(sightings, [file], { ...NO_FILTER, label: 'car' }).shown).toEqual([sightings[1]]);
    expect(describeFilter({ ...NO_FILTER, label: 'car' })).toBe('Car');
  });

  test('opens scans saved before reviews existed', () => {
    const old = JSON.parse(JSON.stringify(result));
    delete old.log;
    delete old.files[0].area;
    delete old.settings.lookFor;
    old.sightings[0] = { ...old.sightings[0], people: 4, label: undefined, stayed: undefined, count: undefined };
    expect(upgrade(old)).toMatchObject({ log: [], reviewer: '' });
    expect(upgrade(old).files[0]!.area).toBeNull();
    expect(upgrade(old).settings.lookFor).toEqual(['person']);
    expect(upgrade(old).sightings[0]).toMatchObject({ label: 'person', stayed: false, count: 4 });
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
    expect(csv).toContain("'=cmd|gate.mp4,People,No,1:00:00,1:00:05,3600,3605.5,\"29 Mar 2026, 00:30:00\",2,0.81");
    expect(csv).toContain('does not prove that nothing was there');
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
    expect(json.sightings[0].count).toBe(2);
  });
});
