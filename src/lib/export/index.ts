import type { AnalysisResult } from '../types';
import { toCsv, toJson, toSrt, toTxt, toVtt } from './text';

export const EXPORT_FORMATS = [
  { id: 'pdf', label: 'PDF report', needsTranscript: false },
  { id: 'xlsx', label: 'Excel', needsTranscript: false },
  { id: 'csv', label: 'CSV', needsTranscript: false },
  { id: 'txt', label: 'Text', needsTranscript: false },
  { id: 'srt', label: 'SRT subtitles', needsTranscript: true },
  { id: 'vtt', label: 'VTT subtitles', needsTranscript: true },
  { id: 'json', label: 'JSON', needsTranscript: false },
] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number]['id'];

export async function buildExport(result: AnalysisResult, format: ExportFormat): Promise<Blob> {
  const text = (content: string, type: string) => new Blob([content], { type: `${type};charset=utf-8` });
  switch (format) {
    case 'pdf':
      return (await import('./pdf')).toPdf(result);
    case 'xlsx':
      return (await import('./xlsx')).toXlsx(result);
    case 'csv':
      return text(toCsv(result), 'text/csv');
    case 'txt':
      return text(toTxt(result), 'text/plain');
    case 'srt':
      return text(toSrt(result.segments), 'application/x-subrip');
    case 'vtt':
      return text(toVtt(result.segments), 'text/vtt');
    case 'json':
      return text(toJson(result), 'application/json');
  }
}

export function exportName(fileName: string, format: ExportFormat): string {
  const stem = fileName
    .replace(/\.[^.]+$/, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\u202A-\u202E\u2066-\u2069<>:"/\\|?*]/g, '')
    .trim();
  return `${stem.slice(0, 100) || 'analysis'}.${format}`;
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
