import { describe, expect, test } from 'vitest';
import { chunkForWhisper, clampRegion, mergeRegions, placeSegments, splitRegions, totalSpeech } from '../../src/lib/regions';

const RATE = 16000;
/** Loud everywhere apart from the given quiet times. */
const audio = (seconds: number, quiet: [number, number][]) => {
  const pcm = new Int16Array(seconds * RATE).fill(8000);
  for (const [from, to] of quiet) pcm.fill(0, from * RATE, to * RATE);
  return pcm;
};

describe('speech regions', () => {
  test('merges close and overlapping regions, in order', () => {
    const merged = mergeRegions([{ start: 5, end: 6 }, { start: 0, end: 1 }, { start: 1.05, end: 2 }, { start: 5.5, end: 7 }], 0.1);
    expect(merged).toEqual([{ start: 0, end: 2 }, { start: 5, end: 7 }]);
    expect(totalSpeech(merged)).toBe(4);
  });

  test('does not change its input', () => {
    const input = [{ start: 0, end: 1 }, { start: 1, end: 2 }];
    mergeRegions(input, 0.1);
    expect(input[0]).toEqual({ start: 0, end: 1 });
  });

  test('clamps to the length of the media', () => {
    expect(clampRegion({ start: -1, end: 12 }, 10)).toEqual({ start: 0, end: 10 });
  });

  test('leaves short regions whole', () => {
    expect(splitRegions([{ start: 1, end: 20 }], audio(30, []))).toEqual([{ start: 1, end: 20 }]);
  });

  test('splits long regions at pauses, under 30 seconds, without gaps', () => {
    const parts = splitRegions([{ start: 2, end: 70 }], audio(80, [[20, 20.5], [45, 45.5]]));
    expect(parts[0]!.end).toBeGreaterThan(20);
    expect(parts[0]!.end).toBeLessThan(20.5);
    expect(parts[1]!.end).toBeGreaterThan(45);
    expect(parts[1]!.end).toBeLessThan(45.5);
    expect(parts.every((p) => p.end - p.start < 30)).toBe(true);
    expect(parts[0]!.start).toBe(2);
    expect(parts.at(-1)!.end).toBe(70);
    parts.slice(1).forEach((part, i) => expect(part.start).toBe(parts[i]!.end));
  });

  test('still splits when there is no pause at all', () => {
    const parts = splitRegions([{ start: 0, end: 100 }], audio(100, []));
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.end - p.start < 30 && p.end > p.start)).toBe(true);
  });
});

describe('chunks for Whisper', () => {
  const pcm = audio(120, []);
  test('joins sentences across short pauses but leaves long silences out', () => {
    const regions = [{ start: 1, end: 3 }, { start: 4, end: 5 }, { start: 20, end: 22 }];
    expect(chunkForWhisper(regions, pcm)).toEqual([{ start: 1, end: 5 }, { start: 20, end: 22 }]);
  });
  test('never exceeds the limit when joining', () => {
    const regions = Array.from({ length: 10 }, (_, i) => ({ start: i * 10, end: i * 10 + 9 }));
    const chunks = chunkForWhisper(regions, pcm);
    expect(chunks.every((c) => c.end - c.start < 30)).toBe(true);
    expect(chunks.at(-1)!.end).toBe(99);
  });
});

test('joined regions keep an average confidence, weighted by length', () => {
  const [joined] = mergeRegions([{ start: 0, end: 3, confidence: 0.9 }, { start: 3, end: 4, confidence: 0.5 }], 0.1);
  expect(joined!.confidence).toBeCloseTo(0.8);
  expect(clampRegion({ start: 0, end: 3, confidence: 0.9 }, 2)).toEqual({ start: 0, end: 2, confidence: 0.9 });
});

describe('placing Whisper segments', () => {
  const chunk = { start: 100, end: 110 };

  test('adds the chunk start to each time', () => {
    const [a, b] = placeSegments(chunk, [{ start: 0.5, end: 3, text: ' Hello ' }, { start: 3, end: 6, text: 'there' }], '2');
    expect(a).toEqual({ id: '2-0', start: 100.5, end: 103, text: 'Hello' });
    expect(b).toEqual({ id: '2-1', start: 103, end: 106, text: 'there' });
  });

  test('fills in a missing end and never passes the chunk', () => {
    const placed = placeSegments(chunk, [{ start: 0, end: 4, text: 'a' }, { start: 4, end: null, text: 'b' }, { start: 28, end: 30, text: 'c' }], 'x');
    expect(placed.every((s) => s.start >= 100 && s.end <= 110 && s.end >= s.start)).toBe(true);
    expect(placed[1]!.end).toBe(110);
  });

  test('drops blanks and descriptions of sounds, but keeps speech that contains brackets', () => {
    const raw = ['', ' ', '[BLANK_AUDIO]', '(music)', '♪ ♪', 'Yes (I think)', '(a) then (b)'].map((text) => ({ start: 0, end: 1, text }));
    expect(placeSegments(chunk, raw, 'x').map((s) => s.text)).toEqual(['Yes (I think)', '(a) then (b)']);
  });
});
