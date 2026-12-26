import type { AnalysisResult, Region, Segment } from './types';

export const CONFIDENCE_NOTE =
  'Confidence is how sure each tool was, not how accurate it was. A tool can be sure and wrong, so lines without a flag can still contain mistakes.';

/**
 * Lines scoring under this are flagged. Chosen by comparing scores with human transcripts: see
 * "Confidence" in DECISIONS.md.
 */
export const LOW_CONFIDENCE = 0.75;

export type CheckReason = 'unsure' | 'repeats';

/** Words Whisper wrote between two timestamps, with the log probability of each token. */
export interface ScoredText {
  text: string;
  logProbs: number[];
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Gives each line the average probability of its words. `groups` holds everything Whisper wrote
 * between timestamps, in order. It can include unfinished text that Whisper then went back and
 * redid, so lines are matched by their words and not just counted off.
 */
export function scoreLines(lines: string[], groups: ScoredText[]): (number | undefined)[] {
  let next = 0;
  return lines.map((line) => {
    const at = groups.findIndex(({ text }, i) => i >= next && squash(text) === squash(line));
    if (at < 0) return undefined;
    next = at + 1;
    const { logProbs } = groups[at]!;
    return logProbs.length > 0 ? Math.exp(logProbs.reduce((a, b) => a + b, 0) / logProbs.length) : undefined;
  });
}

/** True for text stuck in a loop. Works on characters, because some languages do not use spaces. */
export function repeatsItself(text: string): boolean {
  const plain = squash(text).toLowerCase();
  const size = 6;
  if (plain.length < 40) return false;
  const pieces = new Set<string>();
  for (let i = 0; i + size <= plain.length; i++) pieces.add(plain.slice(i, i + size));
  return pieces.size / (plain.length - size + 1) < 0.5;
}

/**
 * Lines a person should check first. Whisper is very confident when it gets stuck repeating
 * itself, so repeats are looked for separately from the score.
 */
export function linesToCheck(segments: Segment[]): Map<string, CheckReason> {
  const reasons = new Map<string, CheckReason>();
  const plain = segments.map((s) => squash(s.text).toLowerCase());
  for (let from = 0; from < segments.length; ) {
    let to = from + 1;
    while (to < segments.length && plain[to] === plain[from]) to++;
    for (let i = from; i < to; i++) {
      const { id, text, confidence, edited } = segments[i]!;
      if (edited || plain[i] === '') continue;
      if (to - from >= 3 || repeatsItself(text)) reasons.set(id, 'repeats');
      else if (confidence !== undefined && confidence < LOW_CONFIDENCE) reasons.set(id, 'unsure');
    }
    from = to;
  }
  return reasons;
}

export const CHECK_LABELS: Record<CheckReason, string> = {
  unsure: 'Check: Whisper was unsure',
  repeats: 'Check: repeated text',
};

export interface ToolConfidence {
  tool: string;
  /** For example "42 lines". */
  found: string;
  average: number | null;
  lowest: number | null;
  /** Only the transcript has a tested cut-off. */
  toCheck: number | null;
}

/** One row for each tool that found something. */
export function confidenceSummary(result: Pick<AnalysisResult, 'regions' | 'segments' | 'frames' | 'screenText'>): ToolConfidence[] {
  const row = (tool: string, one: string, many: string, count: number, scores: (number | undefined)[], toCheck: number | null = null) => {
    const known = scores.filter((s) => s !== undefined);
    return {
      tool,
      found: `${count} ${count === 1 ? one : many}`,
      average: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
      lowest: known.length ? known.reduce((a, b) => Math.min(a, b)) : null,
      toCheck,
    };
  };
  const seen = (kind: 'face' | 'object') =>
    result.frames.flatMap((f) => f.detections.filter((d) => d.kind === kind).map((d) => d.score));
  const { segments, screenText } = result;
  const regions: Region[] = result.regions ?? [];
  const reasons = linesToCheck(segments);
  // A high score on repeated text would make the average look better than it is.
  const lineScores = segments.filter((s) => reasons.get(s.id) !== 'repeats').map((s) => s.confidence);
  const faces = seen('face');
  const objects = seen('object');
  return [
    row('Speech detection', 'section', 'sections', regions.length, regions.map((r) => r.confidence)),
    row('Transcript', 'line', 'lines', segments.length, lineScores, reasons.size),
    row('Faces', 'detection', 'detections', faces.length, faces),
    row('Objects', 'detection', 'detections', objects.length, objects),
    row('On-screen text', 'reading', 'readings', screenText.length, screenText.map((t) => t.confidence)),
  ].filter((r) => !r.found.startsWith('0 '));
}

/** "87%" */
export const showConfidence = (value: number) => `${Math.round(value * 100)}%`;

/** "42 lines, average 81%, lowest 35%, 5 to check" */
export function describeConfidence({ found, average, lowest, toCheck }: ToolConfidence): string {
  const scores = average === null || lowest === null ? 'no score' : `average ${showConfidence(average)}, lowest ${showConfidence(lowest)}`;
  return `${found}, ${scores}${toCheck === null ? '' : `, ${toCheck} to check`}`;
}
