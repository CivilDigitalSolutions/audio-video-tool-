import { describe, expect, test } from 'vitest';
import { exportName } from '../../src/lib/export';
import { fitsBuiltInFont } from '../../src/lib/export/pdf';
import { describeFrame } from '../../src/lib/export/shared';
import { csvCell, toCsv, toJson, toSrt, toTxt, toVtt } from '../../src/lib/export/text';
import { toSheets } from '../../src/lib/export/xlsx';
import { clock, fileSize, spokenDuration, timestamp } from '../../src/lib/format';
import type { AnalysisResult } from '../../src/lib/types';

const box = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
const result: AnalysisResult = {
  fileName: 'meeting.mp4',
  kind: 'video',
  duration: 3700,
  analysedAt: '2026-01-02T03:04:05.000Z',
  regions: [{ start: 1, end: 4 }],
  segments: [
    { id: '0-0', start: 1.5, end: 3.25, text: 'Hello <b>there</b> & welcome', confidence: 0.42 },
    { id: '0-1', start: 3661.0004, end: 3661.0004, text: 'It was corrected\nby hand --> yes', edited: true },
    { id: '0-2', start: 3662, end: 3663, text: '  ' },
  ],
  transcript: { model: 'Whisper base', language: 'English', languageDetected: true },
  frames: [{ time: 2, detections: [{ kind: 'face', label: 'face', score: 0.9, box }, { kind: 'object', label: 'tie', score: 0.5, box }] }],
  screenText: [{ time: 3, text: '=HYPERLINK("http://evil.example")', confidence: 0.8 }],
};

describe('times', () => {
  test('formats clocks and timestamps', () => {
    expect([clock(7.9), clock(754), clock(3723)]).toEqual(['0:07', '12:34', '1:02:03']);
    expect(timestamp(3661.0004, ',')).toBe('01:01:01,000');
    // Rounding must carry, never print 60 seconds or 1000 ms.
    expect(timestamp(59.9996, '.')).toBe('00:01:00.000');
    expect(spokenDuration(3661)).toBe('1 hour 1 minute 1 second');
    expect([fileSize(0), fileSize(400), fileSize(40.8e6), fileSize(1.2e9)]).toEqual(['0 KB', '1 KB', '41 MB', '1.2 GB']);
  });
});

describe('subtitles', () => {
  test('writes SRT, with edits, and skips blank lines', () => {
    expect(toSrt(result.segments)).toBe(
      '1\n00:00:01,500 --> 00:00:03,250\nHello <b>there</b> & welcome\n\n' +
        '2\n01:01:01,000 --> 01:01:01,100\nIt was corrected by hand → yes\n',
    );
  });

  test('writes VTT and escapes markup', () => {
    expect(toVtt(result.segments)).toBe(
      'WEBVTT\n\n00:00:01.500 --> 00:00:03.250\nHello &lt;b&gt;there&lt;/b&gt; &amp; welcome\n\n' +
        '01:01:01.000 --> 01:01:01.100\nIt was corrected by hand --&gt; yes\n',
    );
  });
});

describe('text, JSON, CSV and Excel', () => {
  test('writes text with times', () => {
    expect(toTxt(result)).toContain('[0:01] Hello <b>there</b> & welcome\n[1:01:01] It was corrected by hand');
    expect(toTxt(result)).toContain('[0:02] 1 face (90%), tie (50%)');
  });

  test('JSON holds the edited transcript', () => {
    const parsed = JSON.parse(toJson(result));
    expect(parsed.format).toBe('civil-transcribe');
    expect(parsed.segments[1]).toMatchObject({ edited: true, text: 'It was corrected\nby hand --> yes' });
    expect(parsed.segments[0].check).toBe('unsure');
    expect(parsed.confidence.note).toContain('not how accurate');
  });

  test('CSV quotes values and disarms formulas', () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', ' =1']) expect(csvCell(bad)).toMatch(/^"?'/);
    expect(csvCell(-1)).toBe('-1');
    const csv = toCsv(result);
    expect(csv.startsWith('\uFEFFType,')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    expect(csv).toContain('Transcript,1:01:01,1:01:01,3661,3661,It was corrected by hand --> yes,,Yes,');
    expect(csv).toContain('& welcome,0.42,No,Check: Whisper was unsure');
    expect(csv).toContain('Transcript confidence: 3 lines, average 42%, lowest 42%, 1 to check');
    expect(csv).toContain('Face,0:02,,2,,face,0.9,');
  });

  test('Excel has a sheet for each kind of result, all outside text typed as text', () => {
    const sheets = toSheets(result);
    expect(sheets.map((s) => s.sheet)).toEqual(['Summary', 'Transcript', 'Speech sections', 'Faces and objects', 'On-screen text']);
    const cells = sheets.flatMap((s) => s.data.slice(1).flat()) as { value: unknown; type: unknown }[];
    expect(cells.every((c) => (typeof c.value === 'string' ? c.type === String : c.type === Number))).toBe(true);
  });
});

test('describes frames', () => {
  const face = { kind: 'face' as const, label: 'face', score: 1, box };
  const person = { kind: 'object' as const, label: 'person', score: 1, box };
  expect(describeFrame({ time: 0, detections: [face, face, person, person] })).toBe('2 faces (100%, 100%), 2 × person (100%, 100%)');
});

test('makes safe file names', () => {
  expect(exportName('a/b:c\u202Egpj.mp3', 'srt')).toBe('abcgpj.srt');
  expect(exportName('.mp3', 'txt')).toBe('analysis.txt');
});

test('knows which text the built-in PDF fonts can show', () => {
  expect(fitsBuiltInFont('Café £5 – “quoted”')).toBe(true);
  expect(fitsBuiltInFont('Здравствуйте')).toBe(false);
  expect(fitsBuiltInFont('こんにちは')).toBe(false);
});
