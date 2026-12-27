import { UserError, isAbort } from '../lib/errors';
import { clock, fileSize } from '../lib/format';
import { DECISION_LABELS, NO_FILTER, applyFilter, describeArea } from '../lib/review';
import { DETECTOR } from '../lib/models';
import { PERSON, objectName, objectNames, soughtAfter } from '../lib/objects';
import { sightingTimes } from '../lib/sightings';
import type { Box, CctvFile, CctvResult, CctvSettings, Decision, LogEntry, ReviewFilter, Sighting } from '../lib/types';
import type { Store } from './store';

export interface CctvState {
  settings: CctvSettings;
  files: CctvFile[];
  sightings: Sighting[];
  scannedAt: string | null;
  log: LogEntry[];
  /** Typed by the user. Nothing checks who they are. */
  reviewer: string;
  /** What the list and the exports show. */
  filter: ReviewFilter;
  /** The files that can be played now. A saved scan has none until its files are added again. */
  urls: Record<string, string>;
}

type RunJob = (stage: string, failed: string, work: (signal: AbortSignal) => Promise<void>) => Promise<void>;
type Progress = (stage: string, done: number, total: number, options?: { secondsLeft?: number; bytes?: boolean }) => void;

/** People are found by the first and objects by the second. */
const detectors = (lookFor: string[]) =>
  [...(lookFor.includes(PERSON) ? ['EfficientDet-Lite2 (int8)'] : []), ...(lookFor.some((l) => l !== PERSON) ? [DETECTOR.name] : [])].join(' and ');

/** Seconds of footage kept before and after a sighting. */
const CLIP_MARGIN = 5;

const newFile = (file: File): CctvFile => ({
  id: crypto.randomUUID(),
  name: file.name,
  size: file.size,
  duration: 0,
  startedAt: '',
  scannedTo: 0,
  finished: false,
  unreadable: 0,
  problem: null,
  area: null,
  modified: file.lastModified ? new Date(file.lastModified).toISOString() : '',
  sha256: null,
  scannedWith: '',
});

/** Everything to do with CCTV scans. The files themselves stay on the disk and out of the store. */
export class CctvController {
  private readonly files = new Map<string, File>();
  private readonly store: Store;
  private readonly job: RunJob;
  private readonly progress: Progress;

  constructor(store: Store, job: RunJob, progress: Progress) {
    this.store = store;
    this.job = job;
    this.progress = progress;
  }

  private get = () => this.store.get().cctv;

  private set(change: Partial<CctvState>) {
    const cctv = this.get();
    if (cctv) this.store.set({ cctv: { ...cctv, ...change } });
  }

  private setFile(id: string, change: Partial<CctvFile>) {
    const files = this.get()?.files.map((f) => (f.id === id ? { ...f, ...change } : f));
    if (files) this.set({ files });
  }

  private record(action: string, detail = '') {
    const cctv = this.get();
    if (!cctv) return;
    this.set({ log: [...cctv.log, { at: new Date().toISOString(), who: cctv.reviewer.trim(), action, detail }] });
    this.store.set({ savedId: null });
  }

  private name = (fileId: string) => this.get()?.files.find((f) => f.id === fileId)?.name ?? '';

  /** Frees the files. The caller clears the state. */
  release() {
    for (const url of Object.values(this.get()?.urls ?? {})) URL.revokeObjectURL(url);
    this.files.clear();
  }

  /** Adds files, or gives a saved scan its files back so they can be played or scanned further. */
  add = (chosen: File[]) =>
    this.job('Checking the files', 'These files could not be added.', async (signal) => {
      const { openFootage } = await import('../engines/footage');
      if (!this.get()) {
        this.store.set({
          cctv: { settings: { lookFor: [PERSON], interval: 1, sensitivity: 'normal', fingerprints: true }, files: [], sightings: [], scannedAt: null, urls: {}, log: [], reviewer: '', filter: NO_FILTER },
        });
      }
      const inOrder = [...chosen].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
      for (const [index, file] of inOrder.entries()) {
        signal.throwIfAborted();
        this.progress('Checking the files', index, inOrder.length);
        const { files, urls } = this.get()!;
        const known = files.find((f) => f.name === file.name && f.size === file.size);
        if (known && this.files.has(known.id)) continue;
        let entry = known ?? newFile(file);
        if (!known) {
          try {
            const footage = await openFootage(file);
            entry = { ...entry, duration: footage.duration };
            footage.close();
          } catch (error) {
            if (!(error instanceof UserError)) throw error;
            entry = { ...entry, problem: `${error.message} ${error.action}` };
          }
        }
        if (known?.sha256) {
          const { fingerprint } = await import('../engines/fingerprint');
          const sha256 = await fingerprint(file, signal, (done, total) => this.progress('Checking this is the same file', done, total, { bytes: true }));
          if (sha256 !== known.sha256) {
            this.record('File refused', `${file.name}: its fingerprint is ${sha256}, not the one recorded`);
            throw new UserError('changed', `${file.name} is not the file that was scanned. Its contents are different.`, 'Find the original file, then add it again.');
          }
          this.record('File matched its fingerprint', file.name);
        }
        this.files.set(entry.id, file);
        this.set({
          files: known ? files : [...files, entry],
          urls: { ...urls, [entry.id]: URL.createObjectURL(file) },
        });
        if (!known) this.record('File added', `${file.name}, ${fileSize(file.size)}${entry.problem ? ', cannot be scanned' : ''}`);
      }
    });

  remove = (id: string) => {
    const cctv = this.get();
    if (!cctv || this.store.get().job) return;
    const { [id]: url, ...urls } = cctv.urls;
    if (url) URL.revokeObjectURL(url);
    this.record('File removed', this.name(id));
    this.files.delete(id);
    this.set({ urls, files: cctv.files.filter((f) => f.id !== id), sightings: cctv.sightings.filter((s) => s.fileId !== id) });
  };

  setSettings = (settings: CctvSettings) => this.set({ settings });

  setStart = (id: string, startedAt: string) => {
    this.setFile(id, { startedAt });
    this.store.set({ savedId: null });
  };

  setReviewer = (reviewer: string) => this.set({ reviewer });

  setFilter = (filter: ReviewFilter) => this.set({ filter });

  /** Lists only things inside `area`, in one file or in all that have not been started. */
  setArea = (id: string, area: Box | null, everyFile: boolean) => {
    const files = this.get()?.files ?? [];
    const applies = (f: CctvFile) => f.scannedTo === 0 && !f.problem && (everyFile || f.id === id);
    this.set({ files: files.map((f) => (applies(f) ? { ...f, area } : f)) });
    this.record('Area chosen', `${everyFile ? 'All files not yet scanned' : this.name(id)}: ${describeArea(area)}`);
  };

  /** A picture to choose the area on. */
  picture = async (id: string, signal: AbortSignal): Promise<string | null> => {
    const file = this.files.get(id);
    if (!file) return null;
    const [{ openFootage }, { firstPicture }] = await Promise.all([import('../engines/footage'), import('../engines/cctv')]);
    const footage = await openFootage(file);
    try {
      return await firstPicture(footage, signal);
    } finally {
      footage.close();
    }
  };

  /** Records a decision or a note. Nothing is ever deleted, so the report shows the whole review. */
  review = (id: string, change: { decision?: Decision | null; note?: string }) => {
    const cctv = this.get();
    const sighting = cctv?.sightings.find((s) => s.id === id);
    if (!cctv || !sighting) return;
    const before = sighting.review;
    const review = { decision: before?.decision ?? null, note: before?.note ?? '', ...change, who: cctv.reviewer.trim(), at: new Date().toISOString() };
    if (review.decision === (before?.decision ?? null) && review.note === (before?.note ?? '')) return;
    this.set({ sightings: cctv.sightings.map((s) => (s.id === id ? { ...s, review } : s)) });
    const where = `${this.name(sighting.fileId)}, ${objectName(sighting.label)}, ${sightingTimes(sighting)}`;
    if (change.decision !== undefined) this.record('Decision', `${where}: ${change.decision ? DECISION_LABELS[change.decision] : 'decision removed'}`);
    if (change.note !== undefined) this.record('Note', `${where}: ${change.note || 'note removed'}`);
  };

  /** Copies the original footage around a sighting into a new file. */
  saveClip = (id: string) =>
    this.job('Copying the clip', 'The clip could not be made.', async (signal) => {
      const sighting = this.get()?.sightings.find((s) => s.id === id);
      const file = sighting && this.files.get(sighting.fileId);
      if (!file) return;
      const [{ copyClip }, { downloadBlob }] = await Promise.all([import('../engines/clip'), import('../lib/export')]);
      const clip = await copyClip(file, Math.max(0, sighting.start - CLIP_MARGIN), sighting.end + CLIP_MARGIN, signal);
      const digest = await crypto.subtle.digest('SHA-256', await clip.blob.arrayBuffer());
      const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      const times = [clip.start, clip.end].map((t) => clock(t).replaceAll(':', '-')).join(' to ');
      const name = `${file.name.replace(/\.[^.]+$/, '')} ${times}${clip.extension}`;
      downloadBlob(clip.blob, name);
      const sound = clip.soundLost ? ' Its sound could not be copied.' : '';
      this.record('Clip saved', `${name}, copied without re-compressing.${sound} SHA-256 ${sha256}`);
      this.store.set({ notice: { what: `Clip saved: ${name}.`, action: `It is copied from the original without re-compressing.${sound}`, tone: 'info' } });
    });

  /** Clears the results so the files can be scanned with different settings. */
  startAgain = () => {
    const cctv = this.get();
    if (!cctv || this.store.get().job) return;
    this.set({ sightings: [], scannedAt: null, filter: NO_FILTER, files: cctv.files.map((f) => ({ ...f, scannedTo: 0, finished: false, unreadable: 0 })) });
    this.record('Results cleared', `${cctv.sightings.length} sightings`);
  };

  /** Scans every file that is not finished, carrying on from where each one stopped. */
  scan = () =>
    this.job('Loading the detector', 'The scan stopped unexpectedly. Everything found so far has been kept.', async (signal) => {
      const waiting = this.get()?.files.filter((f) => !f.finished && !f.problem && this.files.has(f.id)) ?? [];
      const { settings } = this.get()!;
      if (waiting.length === 0 || settings.lookFor.length === 0) return;
      this.record('Scan started', `${waiting.length} files, looking for ${objectNames(settings.lookFor)}, a picture every ${settings.interval} s, ${settings.sensitivity} sensitivity`);
      if (settings.fingerprints) {
        const { fingerprint } = await import('../engines/fingerprint');
        // Made before the scan, so the record shows exactly what was scanned.
        for (const [index, { id, name }] of waiting.filter((f) => !f.sha256).entries()) {
          const stage = `Making a fingerprint of file ${index + 1}`;
          const sha256 = await fingerprint(this.files.get(id)!, signal, (done, total) => this.progress(stage, done, total, { bytes: true }));
          this.setFile(id, { sha256 });
          this.record('Fingerprint made', `${name}: SHA-256 ${sha256}`);
        }
      }
      this.progress('Loading the detector', 0, 0);
      const [{ Finder, scanFootage }, { openFootage }] = await Promise.all([import('../engines/cctv'), import('../engines/footage')]);
      const awake = await stayAwake();
      const finder = await Finder.load(settings, signal, (done, of) => this.progress('Downloading the detector', done, of, { bytes: true })).catch((error: unknown) => {
        awake();
        throw error;
      });
      const looking = `Looking for ${soughtAfter(settings.lookFor)}`;
      const total = waiting.reduce((sum, f) => sum + f.duration - f.scannedTo, 0);
      const began = performance.now();
      let before = 0;
      try {
        for (const [index, file] of waiting.entries()) {
          const stage = waiting.length === 1 ? looking : `${looking}, file ${index + 1} of ${waiting.length}`;
          let reached = file.scannedTo;
          let shown = 0;
          let footage: Awaited<ReturnType<typeof openFootage>> | null = null;
          try {
            footage = await openFootage(this.files.get(file.id)!);
            this.setFile(file.id, { scannedWith: `${__APP_NAME__} ${__APP_VERSION__}, ${detectors(settings.lookFor)}` });
            await scanFootage(footage, file.id, file.scannedTo, file.area, settings, finder, {
              signal,
              onTime: (time) => {
                reached = time;
                const now = performance.now();
                if (now - shown < 250) return;
                shown = now;
                const done = before + time - file.scannedTo;
                const elapsed = (now - began) / 1000;
                this.progress(stage, done, total, { secondsLeft: elapsed > 5 && done > 0 ? (elapsed / done) * (total - done) : undefined });
              },
              onSighting: (sighting) => this.keep(sighting),
              onDamage: (seconds) => {
                const current = this.get()?.files.find((f) => f.id === file.id);
                this.setFile(file.id, { unreadable: (current?.unreadable ?? 0) + seconds });
              },
            });
            this.setFile(file.id, { finished: true, scannedTo: file.duration });
            this.record('File scanned', file.name);
          } catch (error) {
            this.setFile(file.id, { scannedTo: reached });
            this.record('Scan stopped', `${file.name}, at ${clock(reached)}`);
            // One bad file must not lose the rest of a long scan.
            if (!(error instanceof UserError) || isAbort(error)) throw error;
            this.setFile(file.id, { problem: `${error.message} ${error.action}` });
          } finally {
            footage?.close();
            if (reached > file.scannedTo) this.set({ scannedAt: new Date().toISOString() });
          }
          before += file.duration - file.scannedTo;
        }
      } finally {
        finder.dispose();
        awake();
      }
    });

  private keep(sighting: Sighting) {
    const sightings = this.get()?.sightings;
    if (!sightings) return;
    const at = sightings.findIndex((s) => s.id === sighting.id);
    this.set({ sightings: at < 0 ? [...sightings, sighting] : sightings.with(at, { ...sighting, review: sightings[at]!.review }) });
  }

  /** Everything, for saving. */
  result(): CctvResult | null {
    const cctv = this.get();
    if (!cctv?.scannedAt) return null;
    const { settings, files, sightings, scannedAt, log, reviewer } = cctv;
    return { settings, files, sightings, scannedAt, log, reviewer };
  }

  /** What an export holds: the sightings that match the filter, and a record that it was made. */
  report(format: string): { result: CctvResult; filter: ReviewFilter; total: number } | null {
    const cctv = this.get();
    if (!cctv?.scannedAt) return null;
    const { shown } = applyFilter(cctv.sightings, cctv.files, cctv.filter);
    this.record('Report exported', `${format}, ${shown.length} of ${cctv.sightings.length} sightings`);
    return { result: { ...this.result()!, sightings: shown }, filter: cctv.filter, total: cctv.sightings.length };
  }
}

/** Long scans need the computer awake. Browsers drop the lock whenever the tab is hidden. */
async function stayAwake(): Promise<() => void> {
  let lock: WakeLockSentinel | null = null;
  let ended = false;
  const ask = async () => {
    if (ended || document.visibilityState !== 'visible') return;
    lock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
    if (ended) void lock?.release();
  };
  const again = () => void ask();
  document.addEventListener('visibilitychange', again);
  await ask();
  return () => {
    ended = true;
    document.removeEventListener('visibilitychange', again);
    void lock?.release();
  };
}
