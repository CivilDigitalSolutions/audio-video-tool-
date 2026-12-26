import type { Row, Sheet } from 'write-excel-file/browser';
import { CHECK_LABELS, linesToCheck } from '../confidence';
import { clock } from '../format';
import type { AnalysisResult } from '../types';
import { MISTAKES_NOTICE, summaryRows } from './shared';

const heading = (...titles: string[]): Row =>
  titles.map((value) => ({ value, fontWeight: 'bold' as const, color: '#FFFFFF', backgroundColor: '#7D0A70' }));

/** Excel rejects control characters and cells over 32,767 characters. */
// eslint-disable-next-line no-control-regex
const clean = (text: string) => text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').slice(0, 32_000);

/** Always typed as text, so nothing in a transcript can run as a formula. */
export const text = (value: string) => ({ value: clean(value), type: String, wrap: true, alignVertical: 'top' as const });
export const seconds = (value: number) => ({ value, type: Number, format: '0.00', alignVertical: 'top' as const });
export const share = (value: number) => ({ value, type: Number, format: '0%', alignVertical: 'top' as const });

const maybeShare = (value: number | undefined) => (value === undefined ? text('') : share(value));

export type NamedSheet = Sheet<Blob> & { sheet: string; data: Row[] };

export const table = (sheet: string, widths: number[], head: string[], rows: Row[]): NamedSheet => ({
  sheet,
  data: [heading(...head), ...rows],
  columns: widths.map((width) => ({ width })),
  stickyRowsCount: 1,
});

export function toSheets(result: AnalysisResult): NamedSheet[] {
  const sheets = [
    table('Summary', [30, 70], ['Detail', 'Value'], [
      ...summaryRows(result).map(([label, value]): Row => [text(label), text(value)]),
      [text('Note'), text(MISTAKES_NOTICE)],
    ]),
  ];
  if (result.segments.length > 0) {
    const reasons = linesToCheck(result.segments);
    sheets.push(
      table('Transcript', [10, 10, 16, 16, 90, 12, 10, 28],
        ['Start', 'End', 'Start (seconds)', 'End (seconds)', 'Text', 'Confidence', 'Edited', 'Check'],
        result.segments.map((s): Row => [
          text(clock(s.start)), text(clock(s.end)), seconds(s.start), seconds(s.end), text(s.text),
          maybeShare(s.confidence), text(s.edited ? 'Yes' : 'No'), text(reasons.has(s.id) ? CHECK_LABELS[reasons.get(s.id)!] : ''),
        ])),
    );
  }
  if (result.regions && result.regions.length > 0) {
    sheets.push(
      table('Speech sections', [10, 10, 16, 16, 18, 12],
        ['Start', 'End', 'Start (seconds)', 'End (seconds)', 'Length (seconds)', 'Confidence'],
        result.regions.map((r): Row => [
          text(clock(r.start)), text(clock(r.end)), seconds(r.start), seconds(r.end), seconds(r.end - r.start), maybeShare(r.confidence),
        ])),
    );
  }
  if (result.frames.length > 0) {
    sheets.push(
      table('Faces and objects', [10, 16, 10, 24, 12, 10, 10, 10, 10],
        ['Time', 'Time (seconds)', 'Type', 'Label', 'Confidence', 'Left', 'Top', 'Width', 'Height'],
        result.frames.flatMap((frame) =>
          frame.detections.map((d): Row => [
            text(clock(frame.time)), seconds(frame.time), text(d.kind === 'face' ? 'Face' : 'Object'), text(d.label),
            share(d.score), share(d.box.x), share(d.box.y), share(d.box.width), share(d.box.height),
          ]))),
    );
  }
  if (result.screenText.length > 0) {
    sheets.push(
      table('On-screen text', [10, 16, 90, 12], ['Time', 'Time (seconds)', 'Text', 'Confidence'],
        result.screenText.map((t): Row => [text(clock(t.time)), seconds(t.time), text(t.text), share(t.confidence)])),
    );
  }
  return sheets;
}

export async function writeSheets(sheets: NamedSheet[]): Promise<Blob> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  return writeXlsxFile(sheets).toBlob();
}

export const toXlsx = (result: AnalysisResult) => writeSheets(toSheets(result));
