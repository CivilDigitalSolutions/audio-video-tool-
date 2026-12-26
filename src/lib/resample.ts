import { SAMPLE_RATE } from './types';

const toInt16 = (value: number) => {
  const clamped = Math.max(-1, Math.min(1, value));
  return Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
};

/** Averages the channels into one. */
export function mixDown(channels: Float32Array[]): Float32Array {
  const first = channels[0] ?? new Float32Array(0);
  if (channels.length === 1) return first;
  const out = new Float32Array(first.length);
  for (const channel of channels) {
    for (let i = 0; i < out.length; i++) out[i]! += channel[i]! / channels.length;
  }
  return out;
}

/** Audio is held as 16-bit samples, which halves the memory of a long recording. */
export function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = toInt16(input[i]!);
  return out;
}

export function int16ToFloat(input: Int16Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i]! / 0x8000;
  return out;
}

/**
 * Resamples a stream of mono chunks to 16 kHz. Each output sample is the average of the input it
 * covers, which removes most of the aliasing. Going up in rate, it interpolates between samples.
 */
export class StreamResampler {
  private readonly step: number;
  private readonly sourceRate: number;
  private readonly chunks: Int16Array[] = [];
  private pending = new Float32Array(0);
  /** Position of the next output sample, measured from the start of `pending`. */
  private position = 0;

  constructor(sourceRate: number) {
    this.sourceRate = sourceRate;
    this.step = sourceRate / SAMPLE_RATE;
  }

  push(chunk: Float32Array) {
    if (this.sourceRate === SAMPLE_RATE) {
      this.chunks.push(floatToInt16(chunk));
      return;
    }
    const input = new Float32Array(this.pending.length + chunk.length);
    input.set(this.pending);
    input.set(chunk, this.pending.length);
    this.convert(input, input.length - Math.max(1, this.step));
  }

  private convert(input: Float32Array, limit: number) {
    const count = Math.max(0, Math.floor((limit - this.position) / this.step) + 1);
    const out = new Int16Array(count);
    for (let i = 0; i < count; i++) {
      const at = this.position + i * this.step;
      if (this.step > 1) {
        const from = Math.floor(at);
        const to = Math.min(input.length, Math.max(from + 1, Math.floor(at + this.step)));
        let sum = 0;
        for (let j = from; j < to; j++) sum += input[j]!;
        out[i] = toInt16(sum / (to - from));
      } else {
        const from = Math.floor(at);
        const a = input[from]!;
        out[i] = toInt16(a + ((input[from + 1] ?? a) - a) * (at - from));
      }
    }
    if (count > 0) this.chunks.push(out);
    const next = this.position + count * this.step;
    const consumed = Math.min(input.length, Math.floor(next));
    this.pending = input.slice(consumed);
    this.position = next - consumed;
  }

  finish(): Int16Array {
    if (this.pending.length > 0) this.convert(this.pending, this.pending.length - 1);
    const total = this.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const out = new Int16Array(total);
    let offset = 0;
    while (this.chunks.length > 0) {
      const chunk = this.chunks.shift()!;
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

export function resampleTo16k(input: Float32Array, sourceRate: number): Int16Array {
  const resampler = new StreamResampler(sourceRate);
  resampler.push(input);
  return resampler.finish();
}

/** Loudest value in each of `count` equal slices, from 0 to 1, for drawing the waveform. */
export function computePeaks(pcm: Int16Array, count: number): number[] {
  const size = Math.max(1, pcm.length / count);
  // Reading every sample of a two-hour file would stall the page, so step through it.
  const stride = Math.max(1, Math.floor(size / 400));
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
    let max = 0;
    const end = Math.min(pcm.length, Math.floor((i + 1) * size));
    for (let j = Math.floor(i * size); j < end; j += stride) max = Math.max(max, Math.abs(pcm[j]!));
    peaks.push(max / 0x8000);
  }
  return peaks;
}
