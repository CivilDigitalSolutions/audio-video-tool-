import type { Row } from 'write-excel-file/browser';
import { showConfidence } from '../confidence';
import { clock, spokenDuration } from '../format';
import { peopleSeen, realTime, sightingTimes } from '../sightings';
import type { CctvFile, CctvResult, Sighting } from '../types';
import { csvFile } from './text';

export const CCTV_FORMATS = [
  { id: 'pdf', label: 'PDF report' },
  { id: 'xlsx', label: 'Excel' },
  { id: 'csv', label: 'CSV' },
  { id: 'json', label: 'JSON' },
] as const;

export type CctvFormat = (typeof CCTV_FORMATS)[number]['id'];

export const CCTV_NOTICE =
  'Produced automatically on this device. People can be missed, and other things can be mistaken for people, so check against the footage. A gap between sightings does not prove that nobody was there. The scan does not identify anyone or say whether two sightings show the same person.';

export function fileState(file: CctvFile): string {
  const damage = file.unreadable >= 1 ? ` ${spokenDuration(file.unreadable)} could not be read.` : '';
  if (file.problem) return file.problem + damage;
  if (file.finished) return `Scanned.${damage}`;
  return (file.scannedTo > 0 ? `Scanned up to ${clock(file.scannedTo)} of ${clock(file.duration)}.` : 'Not scanned.') + damage;
}

function summary({ settings, files, sightings, scannedAt }: CctvResult): [string, string][] {
  return [
    ['Files', String(files.length)],
    ['Footage scanned', clock(files.reduce((sum, f) => sum + f.scannedTo, 0))],
    ['Sightings listed', String(sightings.length)],
    ['Pictures checked', `One about every ${spokenDuration(settings.interval)}`],
    ['Sensitivity', settings.sensitivity === 'high' ? 'High' : 'Normal'],
    ['Scanned on', new Date(scannedAt).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })],
    ['Notice', CCTV_NOTICE],
  ];
}

const lookup = (result: CctvResult) => {
  const files = new Map(result.files.map((f) => [f.id, f]));
  return (s: Sighting) => files.get(s.fileId);
};

export function cctvCsv(result: CctvResult): string {
  const fileOf = lookup(result);
  const round = (n: number) => Number(n.toFixed(2));
  return csvFile([
    ['Type', 'File', 'Start', 'End', 'Start (seconds)', 'End (seconds)', 'Recorder time', 'Most people at once', 'Confidence', 'Detail'],
    ...summary(result).map(([label, value]) => ['Summary', '', '', '', '', '', '', '', '', `${label}: ${value}`]),
    ...result.files.map((f) => ['File', f.name, '', clock(f.duration), '', round(f.duration), realTime(f, 0), '', '', fileState(f)]),
    ...result.sightings.map((s) => [
      'Sighting', fileOf(s)?.name ?? '', clock(s.start), clock(s.end), round(s.start), round(s.end),
      realTime(fileOf(s), s.start), s.people, round(s.confidence), '',
    ]),
  ]);
}

/** Leaves the pictures out, which would make the file very large. */
export const cctvJson = (result: CctvResult) =>
  `${JSON.stringify(
    {
      format: 'civil-transcribe-cctv',
      version: 1,
      notice: CCTV_NOTICE,
      ...result,
      sightings: result.sightings.map((sighting) => ({ ...sighting, picture: undefined })),
    },
    null,
    2,
  )}\n`;

async function cctvXlsx(result: CctvResult): Promise<Blob> {
  const { seconds, share, table, text, writeSheets } = await import('./xlsx');
  const fileOf = lookup(result);
  return writeSheets([
    table('Summary', [30, 90], ['Detail', 'Value'], summary(result).map(([label, value]): Row => [text(label), text(value)])),
    table('Sightings', [40, 10, 10, 16, 16, 24, 20, 12],
      ['File', 'Start', 'End', 'Start (seconds)', 'End (seconds)', 'Recorder time', 'Most people at once', 'Confidence'],
      result.sightings.map((s): Row => [
        text(fileOf(s)?.name ?? ''), text(clock(s.start)), text(clock(s.end)), seconds(s.start), seconds(s.end),
        text(realTime(fileOf(s), s.start)), { value: s.people, type: Number, alignVertical: 'top' }, share(s.confidence),
      ])),
    table('Files', [40, 12, 24, 70], ['File', 'Length', 'Recorder start time', 'Result'],
      result.files.map((f): Row => [text(f.name), text(clock(f.duration)), text(realTime(f, 0)), text(fileState(f))])),
  ]);
}

async function cctvPdf(result: CctvResult): Promise<Blob> {
  const { makePdf } = await import('./pdf');
  return makePdf('CCTV scan', 'CCTV scan report', CCTV_NOTICE, (page) => {
    page.heading('Summary');
    for (const [label, value] of summary(result)) if (label !== 'Notice') page.row(label, value, 72);
    for (const file of result.files) {
      page.heading(file.name);
      const started = realTime(file, 0);
      page.text(`Length ${clock(file.duration)}.${started ? ` Recording started ${started}.` : ''} ${fileState(file)}`);
      page.gap(3);
      const seen = result.sightings.filter((s) => s.fileId === file.id);
      if (seen.length === 0) page.text('No sightings listed.');
      for (const s of seen) {
        const real = realTime(file, s.start);
        page.picture(s.picture, { width: 56, height: 31.5 }, [
          sightingTimes(s), ...(real ? [real] : []), peopleSeen(s), `${showConfidence(s.confidence)} confident`,
        ]);
      }
    }
  });
}

export async function buildCctvExport(result: CctvResult, format: CctvFormat): Promise<Blob> {
  switch (format) {
    case 'pdf':
      return cctvPdf(result);
    case 'xlsx':
      return cctvXlsx(result);
    case 'csv':
      return new Blob([cctvCsv(result)], { type: 'text/csv;charset=utf-8' });
    case 'json':
      return new Blob([cctvJson(result)], { type: 'application/json;charset=utf-8' });
  }
}
