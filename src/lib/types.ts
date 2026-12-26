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

export interface CctvSettings {
  /** Seconds between the pictures that are checked. */
  interval: number;
  sensitivity: 'normal' | 'high';
}

export interface CctvFile {
  id: string;
  name: string;
  size: number;
  duration: number;
  /** The recorder's date and time at the start of the file, as "2026-01-31T18:00". Empty if not given. */
  startedAt: string;
  /** Seconds checked so far. */
  scannedTo: number;
  finished: boolean;
  /** Seconds that could not be read because the file is damaged. */
  unreadable: number;
  /** Why the file cannot be scanned. */
  problem: string | null;
}

/** A stretch of time with at least one person in view. */
export interface Sighting {
  id: string;
  fileId: string;
  start: number;
  end: number;
  /** The most people seen in any one picture. */
  people: number;
  confidence: number;
  /** The clearest picture, as a small JPEG data URL. */
  picture: string | null;
}

export interface CctvResult {
  settings: CctvSettings;
  files: CctvFile[];
  sightings: Sighting[];
  scannedAt: string;
}

export interface SavedResult extends AnalysisResult {
  id: string;
  /** Present when this is a CCTV scan. */
  cctv?: CctvResult;
}
