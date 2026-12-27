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
  /** The detector's names for what to look for. */
  lookFor: string[];
  /** Seconds between the pictures that are checked. */
  interval: number;
  sensitivity: 'normal' | 'high';
  /** Makes a SHA-256 of each file before scanning it. */
  fingerprints: boolean;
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
  /** Only things inside this area are listed. Null means the whole picture. */
  area: Box | null;
  /** When the file says it was last changed, as an ISO date. */
  modified: string;
  sha256: string | null;
  /** The app version and detector that scanned it. */
  scannedWith: string;
}

export type Decision = 'relevant' | 'again' | 'no' | 'mistake';

export interface Review {
  decision: Decision | null;
  note: string;
  who: string;
  at: string;
}

/** One line of the record of what was done, when, and by whom. Lines are only ever added. */
export interface LogEntry {
  at: string;
  who: string;
  action: string;
  detail: string;
}

export interface ReviewFilter {
  /** Recorder times such as "18:00". Empty means no limit. */
  from: string;
  to: string;
  decision: Decision | 'all' | 'open';
  /** One type of thing, or "all". */
  label: string;
}

/** A stretch of time with at least one thing of one type in view. */
export interface Sighting {
  id: string;
  fileId: string;
  start: number;
  end: number;
  /** The detector's name for what was seen, such as "person". */
  label: string;
  /** True for one object that did not move. */
  stayed: boolean;
  /** The most seen in any one picture. */
  count: number;
  confidence: number;
  /** The clearest picture, as a small JPEG data URL. */
  picture: string | null;
  review?: Review;
}

export interface CctvResult {
  settings: CctvSettings;
  files: CctvFile[];
  sightings: Sighting[];
  scannedAt: string;
  log: LogEntry[];
  reviewer: string;
}

export interface SavedResult extends AnalysisResult {
  id: string;
  /** Present when this is a CCTV scan. */
  cctv?: CctvResult;
}
