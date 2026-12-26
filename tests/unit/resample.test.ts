import { describe, expect, test } from 'vitest';
import { StreamResampler, computePeaks, floatToInt16, int16ToFloat, mixDown, resampleTo16k } from '../../src/lib/resample';

const sine = (hz: number, rate: number, seconds: number) =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));

const crossings = (pcm: Int16Array) => {
  let count = 0;
  for (let i = 1; i < pcm.length; i++) if (pcm[i - 1]! < 0 && pcm[i]! >= 0) count++;
  return count;
};

describe('resampling to 16 kHz', () => {
  test.each([8000, 16000, 22050, 44100, 48000])('keeps length and pitch from %i Hz', (rate) => {
    const out = resampleTo16k(sine(440, rate, 2), rate);
    expect(Math.abs(out.length - 32000)).toBeLessThanOrEqual(2);
    expect(Math.abs(crossings(out) - 880)).toBeLessThanOrEqual(2);
  });

  test('gives the same result in small chunks as in one go', () => {
    const input = sine(300, 44100, 1);
    const whole = resampleTo16k(input, 44100);
    const resampler = new StreamResampler(44100);
    for (let i = 0; i < input.length; i += 1024) resampler.push(input.subarray(i, i + 1024));
    const pieces = resampler.finish();
    expect(Math.abs(pieces.length - whole.length)).toBeLessThanOrEqual(1);
    let worst = 0;
    for (let i = 0; i < Math.min(pieces.length, whole.length) - 2; i++) worst = Math.max(worst, Math.abs(pieces[i]! - whole[i]!));
    expect(worst).toBeLessThan(400);
  });

  test('does not drift over a long stream', () => {
    const resampler = new StreamResampler(44100);
    const second = new Float32Array(44100);
    for (let i = 0; i < 600; i++) resampler.push(second);
    expect(Math.abs(resampler.finish().length - 600 * 16000)).toBeLessThanOrEqual(2);
  });

  test('mixes channels to their average', () => {
    expect([...mixDown([Float32Array.of(1, 0), Float32Array.of(0, 0.5)])]).toEqual([0.5, 0.25]);
  });

  test('clips loud samples instead of wrapping them', () => {
    expect([...floatToInt16(Float32Array.of(2, -2, 0))]).toEqual([32767, -32768, 0]);
    expect(int16ToFloat(Int16Array.of(-32768))[0]).toBe(-1);
  });

  test('finds peaks', () => {
    const pcm = new Int16Array(1000);
    pcm[750] = 16384;
    expect(computePeaks(pcm, 4)).toEqual([0, 0, 0, 0.5]);
  });
});
