import type { Sensitivity } from '../engines/vad';
import type { DeviceInfo } from '../lib/capabilities';
import type { Region, SavedResult, ScreenText, Segment, TranscriptInfo, VisionFrame } from '../lib/types';
import type { CctvState } from './cctv';

export interface Media {
  name: string;
  kind: 'audio' | 'video';
  duration: number;
  /** Null for a saved result whose file has not been opened again. */
  url: string | null;
  playable: boolean;
}

export interface Job {
  kind: 'open' | 'speech' | 'transcribe' | 'video' | 'cctv';
  stage: string;
  done: number;
  /** Zero when the amount of work is not known. */
  total: number;
  /** True when done and total are bytes. */
  bytes: boolean;
  /** An estimate, for long jobs. */
  secondsLeft?: number;
}

export interface Notice {
  what: string;
  action: string;
  tone: 'error' | 'info';
}

export interface AppState {
  device: DeviceInfo | null;
  media: Media | null;
  /** Set while scanning CCTV, instead of `media`. */
  cctv: CctvState | null;
  /** True once the audio is decoded and held in memory. */
  hasAudio: boolean;
  peaks: number[] | null;
  sensitivity: Sensitivity;
  regions: Region[] | null;
  segments: Segment[];
  transcript: TranscriptInfo | null;
  frames: VisionFrame[];
  screenText: ScreenText[];
  /** True once a video check has finished, so an empty result can be explained. */
  videoChecked: boolean;
  analysedAt: string | null;
  job: Job | null;
  notice: Notice | null;
  /** Set when a file is over the suggested limit, until the user decides. */
  overLimit: { file: File; reason: string } | null;
  savedId: string | null;
  saved: SavedResult[];
  storageBytes: number | null;
}

export const INITIAL: AppState = {
  device: null,
  media: null,
  cctv: null,
  hasAudio: false,
  peaks: null,
  sensitivity: 'medium',
  regions: null,
  segments: [],
  transcript: null,
  frames: [],
  screenText: [],
  videoChecked: false,
  analysedAt: null,
  job: null,
  notice: null,
  overLimit: null,
  savedId: null,
  saved: [],
  storageBytes: null,
};

export class Store {
  private state: AppState = INITIAL;
  private readonly listeners = new Set<() => void>();

  get = () => this.state;

  set = (change: Partial<AppState>) => {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}
