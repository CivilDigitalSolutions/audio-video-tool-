import { SAMPLE_RATE, type Region, type Segment } from './types';

/** Whisper accepts 30 seconds at most. Staying under it avoids its own, less reliable, chunking. */
export const MAX_CHUNK_SECONDS = 28;
const MIN_CHUNK_SECONDS = 12;

export function clampRegion(region: Region, duration: number): Region {
  const start = Math.min(Math.max(0, region.start), duration);
  return { ...region, start, end: Math.min(Math.max(start, region.end), duration) };
}

/** Sorts, then joins regions that overlap or have less than `gap` seconds between them. */
export function mergeRegions(regions: Region[], gap: number): Region[] {
  const merged: Region[] = [];
  for (const region of [...regions].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && region.start - last.end <= gap) {
      if (last.confidence !== undefined && region.confidence !== undefined) {
        const [a, b] = [last.end - last.start, region.end - region.start];
        last.confidence = a + b > 0 ? (last.confidence * a + region.confidence * b) / (a + b) : last.confidence;
      }
      last.end = Math.max(last.end, region.end);
    } else merged.push({ ...region });
  }
  return merged.filter((region) => region.end > region.start);
}

/** Finds the middle of the quietest 200 ms between two times. */
function quietestPoint(pcm: Int16Array, from: number, to: number): number {
  const window = Math.floor(SAMPLE_RATE * 0.2);
  const hop = Math.floor(window / 4);
  let best = Math.floor(to * SAMPLE_RATE) - window;
  let bestEnergy = Infinity;
  for (let at = Math.floor(from * SAMPLE_RATE); at + window <= to * SAMPLE_RATE; at += hop) {
    let energy = 0;
    for (let i = at; i < at + window; i += 4) energy += (pcm[i] ?? 0) ** 2;
    if (energy < bestEnergy) {
      bestEnergy = energy;
      best = at;
    }
  }
  return (best + window / 2) / SAMPLE_RATE;
}

/** Splits long regions at their quietest moments so each part is short enough for Whisper. */
export function splitRegions(regions: Region[], pcm: Int16Array, max = MAX_CHUNK_SECONDS): Region[] {
  const min = Math.min(MIN_CHUNK_SECONDS, max / 2);
  const parts: Region[] = [];
  for (const region of regions) {
    let start = region.start;
    while (region.end - start > max) {
      const cut = quietestPoint(pcm, start + min, start + max);
      parts.push({ start, end: cut });
      start = cut;
    }
    parts.push({ start, end: region.end });
  }
  return parts;
}

/**
 * Turns speech regions into the pieces given to Whisper. Regions separated by a short pause go
 * together: a sentence cut at each breath loses the context Whisper needs to hear it correctly.
 * Longer silences are never included, because Whisper can invent words for them.
 */
export function chunkForWhisper(regions: Region[], pcm: Int16Array, maxPause = 2): Region[] {
  const chunks: Region[] = [];
  for (const part of splitRegions(regions, pcm)) {
    const last = chunks.at(-1);
    if (last && part.start - last.end <= maxPause && part.end - last.start <= MAX_CHUNK_SECONDS) last.end = part.end;
    else chunks.push({ ...part });
  }
  return chunks;
}

export const totalSpeech = (regions: Region[]) =>
  regions.reduce((sum, region) => sum + region.end - region.start, 0);

export interface RawSegment {
  /** Seconds from the start of the chunk, as Whisper reports them. */
  start: number | null;
  end: number | null;
  text: string;
  confidence?: number | undefined;
}

/** Text such as "[BLANK_AUDIO]" or "(music)" describes a sound. It is not something anyone said. */
const isSoundLabel = (text: string) => /^(\[[^\]]*\]|\([^)]*\)|[♪\s]+)$/.test(text);

/** Moves segment times from the start of a chunk to the start of the media, within the chunk. */
export function placeSegments(chunk: Region, raw: RawSegment[], idPrefix: string): Segment[] {
  const length = chunk.end - chunk.start;
  const kept = raw
    .map((segment) => ({ ...segment, text: segment.text.trim() }))
    .filter((segment) => segment.text !== '' && !isSoundLabel(segment.text));
  let previousEnd = 0;
  return kept.map((segment, index) => {
    const start = Math.min(Math.max(segment.start ?? previousEnd, previousEnd), length);
    const nextStart = kept[index + 1]?.start ?? length;
    const wanted = segment.end !== null && segment.end > start ? segment.end : nextStart;
    const end = Math.min(Math.max(wanted, start), length);
    previousEnd = end;
    const placed: Segment = { id: `${idPrefix}-${index}`, start: chunk.start + start, end: chunk.start + end, text: segment.text };
    if (segment.confidence !== undefined) placed.confidence = segment.confidence;
    return placed;
  });
}
