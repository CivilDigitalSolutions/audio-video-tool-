import { describe, expect, test } from 'vitest';
import { confidenceSummary, describeConfidence, linesToCheck, repeatsItself, scoreLines } from '../../src/lib/confidence';
import type { Segment } from '../../src/lib/types';

const line = (id: string, text: string, confidence?: number, edited?: boolean): Segment => ({
  id, start: 0, end: 1, text, ...(confidence !== undefined && { confidence }), ...(edited && { edited }),
});
const half = Math.log(0.5);

describe('scoring lines', () => {
  test('averages probabilities, and matches by words when Whisper redid a line', () => {
    const groups = [
      { text: ' Hello there.', logProbs: [0, 0] },
      { text: ' And th', logProbs: [-5] },
      { text: ' And then', logProbs: [half, half] },
    ];
    const [a, b] = scoreLines(['Hello there.', 'And then'], groups);
    expect(a).toBe(1);
    expect(b).toBeCloseTo(0.5);
  });

  test('gives no score to a line it cannot match, and still scores the next', () => {
    expect(scoreLines(['Changed', 'Same'], [{ text: 'Original', logProbs: [half] }, { text: 'Same', logProbs: [0] }])).toEqual([undefined, 1]);
  });
});

describe('repeated text', () => {
  test('finds loops, with or without spaces between words', () => {
    expect(repeatsItself(` I think it's${' not a product that is'.repeat(6)}`)).toBe(true);
    expect(repeatsItself('ご視聴ありがとうございました'.repeat(5))).toBe(true);
  });

  test('leaves ordinary emphasis alone', () => {
    expect(repeatsItself('No, no, no, no.')).toBe(false);
    expect(repeatsItself('Ask not what your country can do for you, ask what you can do for your country.')).toBe(false);
  });
});

describe('lines to check', () => {
  test('flags low scores and three identical lines in a row, whatever their score', () => {
    const segments = [line('a', 'Fine', 0.9), line('b', 'Unsure', 0.5), ...['c', 'd', 'e'].map((id) => line(id, 'Thank you.', 0.95)), line('f', 'Old result')];
    expect([...linesToCheck(segments)]).toEqual([['b', 'unsure'], ['c', 'repeats'], ['d', 'repeats'], ['e', 'repeats']]);
  });

  test('does not flag lines a person has edited', () => {
    expect(linesToCheck([line('a', 'Corrected', 0.2, true)]).size).toBe(0);
  });
});

test('summarises each tool, leaving repeated lines out of the average', () => {
  const summary = confidenceSummary({
    regions: [{ start: 0, end: 1 }],
    segments: [line('a', 'Good', 0.8), line('b', 'the same words again and again and '.repeat(4), 0.99)],
    frames: [],
    screenText: [],
  });
  expect(summary.map(describeConfidence)).toEqual(['1 section, no score', '2 lines, average 80%, lowest 80%, 1 to check']);
});
