import { CHECK_LABELS, CONFIDENCE_NOTE, confidenceSummary, linesToCheck } from '../confidence';
import { clock, timestamp } from '../format';
import type { AnalysisResult, Segment } from '../types';
import { describeFrame, summaryRows } from './shared';

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const spoken = (segments: Segment[]) => segments.filter((segment) => oneLine(segment.text) !== '');

export function toTxt(result: AnalysisResult): string {
  const lines = spoken(result.segments).map((s) => `[${clock(s.start)}] ${oneLine(s.text)}`);
  if (result.frames.length > 0) {
    lines.push('', 'Faces and objects', ...result.frames.map((f) => `[${clock(f.time)}] ${describeFrame(f)}`));
  }
  if (result.screenText.length > 0) {
    lines.push('', 'On-screen text', ...result.screenText.map((t) => `[${clock(t.time)}] ${oneLine(t.text)}`));
  }
  return `${lines.join('\n').trim()}\n`;
}

/** A cue must last for some time, or players skip it. */
const cueEnd = (segment: Segment) => Math.max(segment.end, segment.start + 0.1);

export function toSrt(segments: Segment[]): string {
  return spoken(segments)
    .map(
      (s, i) =>
        // "-->" inside the text would be read as a new cue.
        `${i + 1}\n${timestamp(s.start, ',')} --> ${timestamp(cueEnd(s), ',')}\n${oneLine(s.text).replaceAll('-->', '→')}\n`,
    )
    .join('\n');
}

const escapeVtt = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function toVtt(segments: Segment[]): string {
  const cues = spoken(segments).map(
    (s) => `${timestamp(s.start, '.')} --> ${timestamp(cueEnd(s), '.')}\n${escapeVtt(oneLine(s.text))}\n`,
  );
  return ['WEBVTT\n', ...cues].join('\n');
}

export function toJson(result: AnalysisResult): string {
  const reasons = linesToCheck(result.segments);
  const segments = result.segments.map((s) => (reasons.has(s.id) ? { ...s, check: reasons.get(s.id) } : s));
  const confidence = { note: CONFIDENCE_NOTE, tools: confidenceSummary(result) };
  return `${JSON.stringify({ format: 'civil-transcribe', version: 1, ...result, segments, confidence }, null, 2)}\n`;
}

/**
 * Quotes a CSV value. A leading apostrophe stops a spreadsheet running text that looks like a
 * formula, which matters because on-screen text and file names come from outside.
 */
export function csvCell(value: string | number): string {
  if (typeof value === 'number') return String(value);
  const safe = /^\s*[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** One table with a row for everything found, in time order within each type. */
export function toCsv(result: AnalysisResult): string {
  const round = (n: number, places = 3) => Number(n.toFixed(places));
  const score = (n: number | undefined) => (n === undefined ? '' : round(n, 2));
  const reasons = linesToCheck(result.segments);
  const rows: (string | number)[][] = [
    ['Type', 'Start', 'End', 'Start (seconds)', 'End (seconds)', 'Text or label', 'Confidence', 'Edited', 'Check'],
  ];
  for (const [label, value] of summaryRows(result)) rows.push(['Summary', '', '', '', '', `${label}: ${value}`, '', '', '']);
  for (const r of result.regions ?? []) {
    rows.push(['Speech section', clock(r.start), clock(r.end), round(r.start), round(r.end), '', score(r.confidence), '', '']);
  }
  for (const s of result.segments) {
    const reason = reasons.get(s.id);
    rows.push([
      'Transcript', clock(s.start), clock(s.end), round(s.start), round(s.end), oneLine(s.text),
      score(s.confidence), s.edited ? 'Yes' : 'No', reason ? CHECK_LABELS[reason] : '',
    ]);
  }
  for (const frame of result.frames) {
    for (const d of frame.detections) {
      rows.push([d.kind === 'face' ? 'Face' : 'Object', clock(frame.time), '', round(frame.time), '', d.label, round(d.score, 2), '', '']);
    }
  }
  for (const t of result.screenText) {
    rows.push(['On-screen text', clock(t.time), '', round(t.time), '', oneLine(t.text), round(t.confidence, 2), '', '']);
  }
  return csvFile(rows);
}

/** The byte order mark makes Excel read accents correctly. */
export const csvFile = (rows: (string | number)[][]) => `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
