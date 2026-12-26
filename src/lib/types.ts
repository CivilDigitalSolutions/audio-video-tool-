export const SAMPLE_RATE = 16_000;

/** Times are always seconds from the start of the media. */
export interface Region {
  start: number;
  end: number;
  /** From 0 to 1. Missing in results saved before the app recorded it. */
  confidence?: number;
}

export interface Segment extends Region {
  id: string;
  text: string;
  edited?: boolean;
}

/** Position as fractions of the frame, from 0 to 1. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Detection {
  kind: 'face' | 'object';
  label: string;
  score: number;
  box: Box;
}

export interface VisionFrame {
  time: number;
  detections: Detection[];
}

export interface ScreenText {
  time: number;
  text: string;
  confidence: number;
}

export interface TranscriptInfo {
  model: string;
  language: string;
  languageDetected: boolean;
}

export interface AnalysisResult {
  fileName: string;
  kind: 'audio' | 'video';
  duration: number;
  analysedAt: string;
  regions: Region[] | null;
  segments: Segment[];
  transcript: TranscriptInfo | null;
  frames: VisionFrame[];
  screenText: ScreenText[];
}

export interface SavedResult extends AnalysisResult {
  id: string;
}
