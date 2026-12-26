import type { Sensitivity } from '../engines/vad';
import type { VideoOptions } from '../engines/video';
import { detectDevice, limitsFor, type ModelId } from '../lib/capabilities';
import { decodeAudio, probeMedia } from '../lib/decode';
import { UserError, isAbort, toUserError } from '../lib/errors';
import { clock, fileSize, spokenDuration } from '../lib/format';
import { languageName } from '../lib/languages';
import { MODELS, isModelDownloaded, pruneModels, removeModels, type Backend } from '../lib/models';
import { computePeaks } from '../lib/resample';
import { NO_FILTER, upgrade } from '../lib/review';
import { deleteAllResults, deleteResult, listResults, saveResult, storageUsed } from '../lib/storage';
import { SAMPLE_RATE, type AnalysisResult, type CctvResult, type SavedResult, type Segment } from '../lib/types';
import { CctvController } from './cctv';
import { INITIAL, Store, type Job } from './store';

const PEAKS = 800;

/** Runs every analysis. It knows nothing about React, which only reads the store. */
export class Controller {
  readonly store = new Store();
  readonly cctv = new CctvController(
    this.store,
    (stage, failed, work) => this.job('cctv', stage, failed, work),
    (stage, done, total, { secondsLeft, bytes = false } = {}) => {
      const { job } = this.store.get();
      if (job) this.store.set({ job: { kind: 'cctv', stage, done, total, bytes, secondsLeft } });
    },
  );
  private pcm: Int16Array | null = null;
  private abort: AbortController | null = null;

  async start() {
    this.store.set({ device: await detectDevice() });
    await pruneModels().catch(() => {});
    await this.refreshSaved();
  }

  get backend(): Backend {
    return this.store.get().device?.webgpu ? 'webgpu' : 'wasm';
  }

  /** Runs one job at a time, turning failures into a message the user can act on. */
  private async job(kind: Job['kind'], stage: string, failed: string, work: (signal: AbortSignal) => Promise<void>) {
    if (this.store.get().job) return;
    const abort = new AbortController();
    this.abort = abort;
    this.store.set({ job: { kind, stage, done: 0, total: 0, bytes: false }, notice: null });
    try {
      await work(abort.signal);
    } catch (error) {
      if (isAbort(error)) {
        this.store.set({ notice: { what: 'Cancelled.', action: 'Anything found so far has been kept.', tone: 'info' } });
      } else {
        const known = toUserError(
          error,
          failed,
          navigator.onLine
            ? 'Close other tabs to free some memory, reload the page, then try again.'
            : 'You are offline, and this needs files that have not been downloaded yet. Connect to the internet, then try again.',
        );
        this.store.set({ notice: { what: known.message, action: known.action, tone: 'error' } });
      }
    } finally {
      this.abort = null;
      this.store.set({ job: null });
      void this.refreshStorage();
    }
  }

  private progress = (stage: string, done: number, total: number, bytes = false) => {
    const { job } = this.store.get();
    if (job) this.store.set({ job: { ...job, stage, done, total, bytes } });
  };

  cancel = () => this.abort?.abort();

  dismissNotice = () => this.store.set({ notice: null });

  /** Forgets the current file and frees its audio. */
  private release() {
    const { media, device, sensitivity, saved, storageBytes } = this.store.get();
    if (media?.url) URL.revokeObjectURL(media.url);
    this.cctv.release();
    this.pcm = null;
    this.store.set({ ...INITIAL, device, sensitivity, saved, storageBytes });
  }

  close = () => {
    if (!this.store.get().job) this.release();
  };

  openFile = async (file: File, { force = false } = {}) => {
    if (this.store.get().job) return;
    this.release();
    let hasSpeechStep = false;
    await this.job('open', 'Opening the file', 'This file could not be opened.', async (signal) => {
      const device = this.store.get().device ?? (await detectDevice());
      const limits = limitsFor(device);
      const where = device.mobile ? 'a phone or tablet' : 'this computer';
      if (!force && file.size > limits.bytes) {
        const reason = `This file is ${fileSize(file.size)}. Files over ${fileSize(limits.bytes)} may be too much for ${where} and could crash the page.`;
        this.store.set({ overLimit: { file, reason } });
        return;
      }
      const url = URL.createObjectURL(file);
      let kept = false;
      try {
        const info = await probeMedia(file, url);
        signal.throwIfAborted();
        if (!force && info.duration !== null && info.duration > limits.seconds) {
          const reason = `This recording lasts ${spokenDuration(info.duration)}. Anything over ${spokenDuration(limits.seconds)} may be too much for ${where} and could crash the page.`;
          this.store.set({ overLimit: { file, reason } });
          return;
        }
        const media = { name: file.name, kind: info.kind, duration: info.duration ?? 0, url, playable: info.playable };
        this.progress('Reading the audio', 0, 0);
        try {
          this.pcm = await decodeAudio(file, {
            signal,
            onProgress: (fraction) => this.progress('Reading the audio', Math.round(fraction * 100), 100),
          });
        } catch (error) {
          // A silent video can still be checked for faces, objects and text.
          const usable = error instanceof UserError && info.kind === 'video' && info.playable && media.duration > 0;
          if (!usable) throw error;
          kept = true;
          this.store.set({ media, notice: { what: error.message, action: error.action, tone: 'info' } });
          return;
        }
        kept = true;
        hasSpeechStep = true;
        this.store.set({
          media: { ...media, duration: this.pcm.length / SAMPLE_RATE },
          hasAudio: true,
          peaks: computePeaks(this.pcm, PEAKS),
        });
      } finally {
        if (!kept) URL.revokeObjectURL(url);
      }
    });
    if (hasSpeechStep) await this.findSpeech();
  };

  confirmOverLimit = (proceed: boolean) => {
    const { overLimit } = this.store.get();
    this.store.set({ overLimit: null });
    if (proceed && overLimit) void this.openFile(overLimit.file, { force: true });
  };

  setSensitivity = (sensitivity: Sensitivity) => {
    this.store.set({ sensitivity });
    if (this.pcm) void this.findSpeech();
  };

  findSpeech = () =>
    this.job('speech', 'Finding speech', 'Speech detection stopped unexpectedly.', async (signal) => {
      const pcm = this.pcm;
      if (!pcm) return;
      const { findSpeech } = await import('../engines/vad');
      const regions = await findSpeech(pcm, this.store.get().sensitivity, { signal, onProgress: this.progress });
      this.store.set({ regions, analysedAt: new Date().toISOString(), savedId: null });
    });

  isDownloaded = (model: ModelId) => isModelDownloaded(MODELS[model], this.backend);

  transcribe = (modelId: ModelId, language: string | null) =>
    this.job('transcribe', 'Starting', 'The transcription stopped unexpectedly.', async (signal) => {
      const { regions } = this.store.get();
      // Whisper invents words when it is given silence, so it never runs without speech.
      if (!this.pcm || !regions || regions.length === 0) return;
      const model = MODELS[modelId];
      const { transcribe } = await import('../engines/whisper');
      this.store.set({
        segments: [],
        transcript: { model: model.name, language: language ? languageName(language) : 'Not yet detected', languageDetected: false },
        savedId: null,
      });
      const result = await transcribe(
        { pcm: this.pcm, regions, model, backend: this.backend, language },
        {
          signal,
          onProgress: (stage, done, total) =>
            this.progress(stage, done, total, stage === 'Loading the transcription model'),
          onPartial: ({ segments }) => this.store.set({ segments: [...this.store.get().segments, ...segments] }),
        },
      );
      this.store.set({
        transcript: { model: model.name, language: languageName(result.language), languageDetected: language === null },
        analysedAt: new Date().toISOString(),
      });
    });

  analyseVideo = (options: VideoOptions) =>
    this.job('video', 'Starting', 'The video check stopped unexpectedly.', async (signal) => {
      const { media } = this.store.get();
      if (!media?.url) return;
      this.store.set({ frames: [], screenText: [], videoChecked: false, savedId: null });
      const { analyseVideo } = await import('../engines/video');
      await analyseVideo(media.url, media.duration, options, {
        signal,
        onProgress: this.progress,
        onFrame: (frame) => this.store.set({ frames: [...this.store.get().frames, frame] }),
        onText: (text) => this.store.set({ screenText: [...this.store.get().screenText, text] }),
      });
      this.store.set({ videoChecked: true, analysedAt: new Date().toISOString() });
    });

  editSegment = (id: string, text: string) => {
    const segments = this.store.get().segments.map((s) => {
      if (s.id !== id || s.text === text) return s;
      // The score was for the words Whisper wrote, not the corrected ones.
      const edited: Segment = { ...s, text, edited: true };
      delete edited.confidence;
      return edited;
    });
    this.store.set({ segments, savedId: null });
  };

  result(): AnalysisResult | null {
    const { media, regions, segments, transcript, frames, screenText, analysedAt } = this.store.get();
    if (!media || !analysedAt) return null;
    return { fileName: media.name, kind: media.kind, duration: media.duration, analysedAt, regions, segments, transcript, frames, screenText };
  }

  save = async () => {
    const cctv = this.cctv.result();
    const result = cctv ? { ...cctvSummary(cctv), cctv } : this.result();
    if (!result) return;
    const id = crypto.randomUUID();
    await this.guard('The results could not be saved.', 'Free some storage space on this device, then try again.', async () => {
      await saveResult({ ...result, id });
      this.store.set({ savedId: id });
    });
  };

  openSaved = (saved: SavedResult) => {
    if (this.store.get().job) return;
    this.release();
    if (saved.cctv) {
      this.store.set({ cctv: { ...upgrade(saved.cctv), urls: {}, filter: NO_FILTER }, savedId: saved.id });
      return;
    }
    this.store.set({
      media: { name: saved.fileName, kind: saved.kind, duration: saved.duration, url: null, playable: false },
      regions: saved.regions,
      segments: saved.segments,
      transcript: saved.transcript,
      frames: saved.frames,
      screenText: saved.screenText,
      analysedAt: saved.analysedAt,
      savedId: saved.id,
    });
  };

  /** Adds the original file back to a saved result so it can be played. */
  attachMedia = async (file: File) => {
    const { media } = this.store.get();
    if (!media) return;
    const url = URL.createObjectURL(file);
    const info = await probeMedia(file, url);
    const different = info.duration !== null && Math.abs(info.duration - media.duration) > 1;
    if (!info.playable || different || this.store.get().media !== media) {
      URL.revokeObjectURL(url);
      this.store.set({
        notice: {
          what: different
            ? `That file lasts ${clock(info.duration!)}, but these results are for one lasting ${clock(media.duration)}.`
            : 'That file could not be played.',
          action: `Choose the original file, ${media.name}.`,
          tone: 'error',
        },
      });
      return;
    }
    this.store.set({ media: { ...media, url, playable: true }, notice: null });
  };

  private async guard(what: string, action: string, work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      console.error(error);
      this.store.set({ notice: { what, action, tone: 'error' } });
    }
    await this.refreshSaved();
  }

  deleteSaved = (id: string) =>
    this.guard('That result could not be deleted.', 'Reload the page, then try again.', async () => {
      await deleteResult(id);
      if (this.store.get().savedId === id) this.store.set({ savedId: null });
    });

  deleteAllSaved = () =>
    this.guard('The saved results could not be deleted.', 'Reload the page, then try again.', async () => {
      await deleteAllResults();
      this.store.set({ savedId: null });
    });

  removeModels = () =>
    this.guard('The downloaded models could not be removed.', 'Reload the page, then try again.', removeModels);

  private async refreshSaved() {
    // Private browsing can block IndexedDB. Everything except saving still works.
    this.store.set({ saved: await listResults().catch(() => []) });
    await this.refreshStorage();
  }

  private refreshStorage = async () => this.store.set({ storageBytes: await storageUsed() });
}

/** What the list of saved results shows for a CCTV scan. */
function cctvSummary({ files, scannedAt }: CctvResult): AnalysisResult {
  return {
    fileName: `CCTV: ${files[0]?.name ?? 'scan'}${files.length > 1 ? ` and ${files.length - 1} more` : ''}`,
    kind: 'video',
    duration: files.reduce((sum, f) => sum + f.duration, 0),
    analysedAt: scannedAt,
    regions: null,
    segments: [],
    transcript: null,
    frames: [],
    screenText: [],
  };
}
