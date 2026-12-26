import { CONFIDENCE_NOTE, confidenceSummary, describeConfidence, showConfidence } from '../confidence';
import { clock } from '../format';
import { totalSpeech } from '../regions';
import type { AnalysisResult, VisionFrame } from '../types';

export const MISTAKES_NOTICE =
  'Produced automatically on this device. It may contain mistakes, so check it against the recording.';

/** "2 faces (94%, 71%), person (89%)". The percentages are how sure the detector was. */
export function describeFrame(frame: VisionFrame): string {
  const groups = new Map<string, number[]>();
  for (const { kind, label, score } of frame.detections) {
    const name = kind === 'face' ? 'face' : label;
    groups.set(name, [...(groups.get(name) ?? []), score]);
  }
  return [...groups]
    .map(([name, scores]) => {
      const n = scores.length;
      const what = name === 'face' ? `${n} ${n === 1 ? 'face' : 'faces'}` : n > 1 ? `${n} × ${name}` : name;
      return `${what} (${scores.map(showConfidence).join(', ')})`;
    })
    .join(', ');
}

/** Label and value pairs that head the PDF and the spreadsheet. */
export function summaryRows(result: AnalysisResult): [string, string][] {
  const rows: [string, string][] = [
    ['File', result.fileName],
    ['Type', result.kind === 'video' ? 'Video' : 'Audio'],
    ['Length', clock(result.duration)],
    ['Analysed', new Date(result.analysedAt).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })],
  ];
  if (result.regions) {
    const speech = totalSpeech(result.regions);
    const share = result.duration > 0 ? Math.round((speech / result.duration) * 100) : 0;
    rows.push(['Speech found', `${clock(speech)} (${share}% of the file)`]);
    rows.push(['Speech sections', String(result.regions.length)]);
  }
  if (result.transcript) {
    const { model, language, languageDetected } = result.transcript;
    rows.push(['Transcription model', model]);
    rows.push(['Language', languageDetected ? `${language} (detected automatically)` : language]);
    const edited = result.segments.filter((s) => s.edited).length;
    if (edited > 0) rows.push(['Lines edited by hand', String(edited)]);
  }
  if (result.frames.length > 0) rows.push(['Video frames with detections', String(result.frames.length)]);
  if (result.screenText.length > 0) rows.push(['On-screen text entries', String(result.screenText.length)]);
  const confidence = confidenceSummary(result);
  for (const tool of confidence) rows.push([`${tool.tool} confidence`, describeConfidence(tool)]);
  if (confidence.length > 0) rows.push(['About confidence', CONFIDENCE_NOTE]);
  return rows;
}
