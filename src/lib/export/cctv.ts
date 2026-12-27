import type { Row } from 'write-excel-file/browser';
import { showConfidence } from '../confidence';
import { clock, fileSize, spokenDuration } from '../format';
import { DECISION_LABELS, describeArea, describeFilter } from '../review';
import { objectName, objectNames } from '../objects';
import { realTime, sightingTimes, whatSeen } from '../sightings';
import type { CctvFile, CctvResult, LogEntry, ReviewFilter, Sighting } from '../types';
import { csvFile } from './text';

export const CCTV_FORMATS = [
  { id: 'pdf', label: 'PDF report' },
  { id: 'xlsx', label: 'Excel' },
  { id: 'csv', label: 'CSV' },
  { id: 'json', label: 'JSON' },
] as const;

export type CctvFormat = (typeof CCTV_FORMATS)[number]['id'];

export const CCTV_NOTICE =
  'Produced automatically on this device. People and objects can be missed or mistaken for something else, so check against the footage. A gap between sightings does not prove that nothing was there. The scan does not identify anyone or say whether two sightings show the same person or object.';

export const EVIDENCE_NOTICE =
  'A matching SHA-256 fingerprint shows that a file has not changed since it was scanned. It says nothing about before then. Reviewers’ names are typed in and not checked, and the times come from this computer’s clock. The log is kept in the browser and is not protected against deliberate tampering, so store exported reports safely.';

/** A scan and how it was filtered for this export. */
export interface CctvReport {
  result: CctvResult;
  filter: ReviewFilter;
  /** How many sightings there are without the filter. */
  total: number;
}

const when = (iso: string) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' }) : '');
const decisionOf = (s: Sighting) => (s.review?.decision ? DECISION_LABELS[s.review.decision] : 'Not reviewed');
const reviewCells = (s: Sighting) => [decisionOf(s), s.review?.note ?? '', s.review?.who ?? '', when(s.review?.at ?? '')];
const logCells = (l: LogEntry) => [when(l.at), l.who || 'No name given', l.action, l.detail];

export function fileState(file: CctvFile): string {
  const damage = file.unreadable >= 1 ? ` ${spokenDuration(file.unreadable)} could not be read.` : '';
  if (file.problem) return file.problem + damage;
  if (file.finished) return `Scanned.${damage}`;
  return (file.scannedTo > 0 ? `Scanned up to ${clock(file.scannedTo)} of ${clock(file.duration)}.` : 'Not scanned.') + damage;
}

function summary({ result: { settings, files, sightings, scannedAt }, filter, total }: CctvReport): [string, string][] {
  const filtered = describeFilter(filter);
  return [
    ['Looked for', objectNames(settings.lookFor)],
    ['Files', String(files.length)],
    ['Footage scanned', clock(files.reduce((sum, f) => sum + f.scannedTo, 0))],
    ['Sightings listed', `${sightings.length} of ${total}${filtered ? `. Filtered by: ${filtered}` : ''}`],
    ['Pictures checked', `One about every ${spokenDuration(settings.interval)}`],
    ['Sensitivity', settings.sensitivity === 'high' ? 'High' : 'Normal'],
    ['Scanned on', new Date(scannedAt).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })],
    ['Report made by', `${__APP_NAME__} ${__APP_VERSION__}`],
    ['Notice', CCTV_NOTICE],
    ['About this evidence', EVIDENCE_NOTICE],
  ];
}

/** What ties the results to one exact file. */
const evidence = (f: CctvFile): [string, string][] => [
  ['Size', `${f.size} bytes (${fileSize(f.size)})`],
  ['File last changed', when(f.modified) || 'Not known'],
  ['SHA-256', f.sha256 ?? 'Not made'],
  ['Area checked', describeArea(f.area)],
  ['Scanned with', f.scannedWith || 'Not recorded'],
];

const lookup = (result: CctvResult) => {
  const files = new Map(result.files.map((f) => [f.id, f]));
  return (s: Sighting) => files.get(s.fileId);
};

export function cctvCsv(report: CctvReport): string {
  const { result } = report;
  const fileOf = lookup(result);
  const round = (n: number) => Number(n.toFixed(2));
  return csvFile([
    ['Type', 'File', 'Seen', 'Stayed in one place', 'Start', 'End', 'Start (seconds)', 'End (seconds)', 'Recorder time', 'Most at once', 'Confidence', 'Detail', 'Decision', 'Note', 'Reviewer', 'Reviewed at'],
    ...summary(report).map(([label, value]) => ['Summary', '', '', '', '', '', '', '', '', '', '', `${label}: ${value}`, '', '', '', '']),
    ...result.files.map((f) => ['File', f.name, '', '', '', clock(f.duration), '', round(f.duration), realTime(f, 0), '', '', [fileState(f), ...evidence(f).map(([label, value]) => `${label}: ${value}`)].join(' | '), '', '', '', '']),
    ...result.sightings.map((s) => [
      'Sighting', fileOf(s)?.name ?? '', objectName(s.label), s.stayed ? 'Yes' : 'No', clock(s.start), clock(s.end), round(s.start), round(s.end),
      realTime(fileOf(s), s.start), s.count, round(s.confidence), '', ...reviewCells(s),
    ]),
    ...result.log.map((l) => ['Log', '', '', '', '', '', '', '', '', '', '', `${l.action}: ${l.detail}`, '', '', l.who, when(l.at)]),
  ]);
}

/** Leaves the pictures out, which would make the file very large. */
export const cctvJson = ({ result, filter, total }: CctvReport) =>
  `${JSON.stringify(
    {
      format: 'civil-transcribe-cctv',
      version: 3,
      madeBy: `${__APP_NAME__} ${__APP_VERSION__}`,
      notice: `${CCTV_NOTICE} ${EVIDENCE_NOTICE}`,
      filter,
      sightingsBeforeFilter: total,
      ...result,
      sightings: result.sightings.map((sighting) => ({ ...sighting, picture: undefined })),
    },
    null,
    2,
  )}\n`;

async function cctvXlsx(report: CctvReport): Promise<Blob> {
  const { result } = report;
  const { seconds, share, table, text, writeSheets } = await import('./xlsx');
  const fileOf = lookup(result);
  return writeSheets([
    table('Summary', [30, 90], ['Detail', 'Value'], summary(report).map(([label, value]): Row => [text(label), text(value)])),
    table('Sightings', [40, 20, 20, 10, 10, 16, 16, 24, 20, 12, 16, 50, 24, 24],
      ['File', 'Seen', 'Stayed in one place', 'Start', 'End', 'Start (seconds)', 'End (seconds)', 'Recorder time', 'Most at once', 'Confidence', 'Decision', 'Note', 'Reviewer', 'Reviewed at'],
      result.sightings.map((s): Row => [
        text(fileOf(s)?.name ?? ''), text(objectName(s.label)), text(s.stayed ? 'Yes' : 'No'), text(clock(s.start)), text(clock(s.end)), seconds(s.start), seconds(s.end),
        text(realTime(fileOf(s), s.start)), { value: s.count, type: Number, alignVertical: 'top' }, share(s.confidence), ...reviewCells(s).map(text),
      ])),
    table('Files', [40, 12, 24, 50, 26, 24, 70, 50, 60], ['File', 'Length', 'Recorder start time', 'Result', 'Size', 'File last changed', 'SHA-256', 'Area checked', 'Scanned with'],
      result.files.map((f): Row => [text(f.name), text(clock(f.duration)), text(realTime(f, 0)), text(fileState(f)), ...evidence(f).map(([, value]) => text(value))])),
    table('Log', [24, 24, 28, 110], ['Time', 'Name', 'Action', 'Detail'], result.log.map((l): Row => logCells(l).map(text))),
  ]);
}

async function cctvPdf(report: CctvReport): Promise<Blob> {
  const { result } = report;
  const { makePdf } = await import('./pdf');
  return makePdf('CCTV scan', 'CCTV scan report', CCTV_NOTICE, (page) => {
    page.heading('Summary');
    for (const [label, value] of summary(report)) if (label !== 'Notice') page.row(label, value, 72);
    for (const file of result.files) {
      page.heading(file.name);
      const started = realTime(file, 0);
      page.text(`Length ${clock(file.duration)}.${started ? ` Recording started ${started}.` : ''} ${fileState(file)}`);
      page.gap(2);
      for (const [label, value] of evidence(file)) page.row(label, value, 52);
      page.gap(3);
      const seen = result.sightings.filter((s) => s.fileId === file.id);
      if (seen.length === 0) page.text('No sightings listed.');
      for (const s of seen) {
        const real = realTime(file, s.start);
        page.picture(s.picture, { width: 56, height: 31.5 }, [
          sightingTimes(s), ...(real ? [real] : []), whatSeen(s), `${showConfidence(s.confidence)} confident`,
          `${decisionOf(s)}${s.review?.who ? `, by ${s.review.who}` : ''}${s.review ? `, ${when(s.review.at)}` : ''}`,
          ...(s.review?.note ? [`Note: ${s.review.note}`] : []),
        ]);
      }
    }
    page.heading('Review log');
    for (const entry of result.log) {
      const [time, who, action, detail] = logCells(entry);
      page.row(time!, `${action}${detail ? `: ${detail}` : ''} (${who})`, 62);
    }
  });
}

export async function buildCctvExport(report: CctvReport, format: CctvFormat): Promise<Blob> {
  switch (format) {
    case 'pdf':
      return cctvPdf(report);
    case 'xlsx':
      return cctvXlsx(report);
    case 'csv':
      return new Blob([cctvCsv(report)], { type: 'text/csv;charset=utf-8' });
    case 'json':
      return new Blob([cctvJson(report)], { type: 'application/json;charset=utf-8' });
  }
}
