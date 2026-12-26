import { UserError, isAbort } from '../lib/errors';
import type { CctvFile, CctvResult, CctvSettings, Sighting } from '../lib/types';
import type { Store } from './store';

export interface CctvState {
  settings: CctvSettings;
  files: CctvFile[];
  sightings: Sighting[];
  scannedAt: string | null;
  /** The files that can be played now. A saved scan has none until its files are added again. */
  urls: Record<string, string>;
}

type RunJob = (stage: string, failed: string, work: (signal: AbortSignal) => Promise<void>) => Promise<void>;
type Progress = (stage: string, done: number, total: number, secondsLeft?: number) => void;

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
          cctv: { settings: { interval: 1, sensitivity: 'normal' }, files: [], sightings: [], scannedAt: null, urls: {} },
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
        this.files.set(entry.id, file);
        this.set({
          files: known ? files : [...files, entry],
          urls: { ...urls, [entry.id]: URL.createObjectURL(file) },
        });
        if (!known) this.store.set({ savedId: null });
      }
    });

  remove = (id: string) => {
    const cctv = this.get();
    if (!cctv || this.store.get().job) return;
    const { [id]: url, ...urls } = cctv.urls;
    if (url) URL.revokeObjectURL(url);
    this.files.delete(id);
    this.set({ urls, files: cctv.files.filter((f) => f.id !== id), sightings: cctv.sightings.filter((s) => s.fileId !== id) });
    this.store.set({ savedId: null });
  };

  setSettings = (settings: CctvSettings) => this.set({ settings });

  setStart = (id: string, startedAt: string) => {
    this.setFile(id, { startedAt });
    this.store.set({ savedId: null });
  };

  removeSighting = (id: string) => {
    this.set({ sightings: this.get()?.sightings.filter((s) => s.id !== id) ?? [] });
    this.store.set({ savedId: null });
  };

  /** Clears the results so the files can be scanned with different settings. */
  startAgain = () => {
    const cctv = this.get();
    if (!cctv || this.store.get().job) return;
    this.set({ sightings: [], scannedAt: null, files: cctv.files.map((f) => ({ ...f, scannedTo: 0, finished: false, unreadable: 0 })) });
    this.store.set({ savedId: null });
  };

  /** Scans every file that is not finished, carrying on from where each one stopped. */
  scan = () =>
    this.job('Loading the person finder', 'The scan stopped unexpectedly. Everything found so far has been kept.', async (signal) => {
      const waiting = this.get()?.files.filter((f) => !f.finished && !f.problem && this.files.has(f.id)) ?? [];
      if (waiting.length === 0) return;
      const { settings } = this.get()!;
      this.store.set({ savedId: null });
      const [{ PersonFinder, scanFootage }, { openFootage }] = await Promise.all([import('../engines/cctv'), import('../engines/footage')]);
      const awake = await stayAwake();
      const finder = await PersonFinder.load(settings, signal).catch((error: unknown) => {
        awake();
        throw error;
      });
      const total = waiting.reduce((sum, f) => sum + f.duration - f.scannedTo, 0);
      const began = performance.now();
      let before = 0;
      try {
        for (const [index, file] of waiting.entries()) {
          const stage = waiting.length === 1 ? 'Looking for people' : `Looking for people, file ${index + 1} of ${waiting.length}`;
          let reached = file.scannedTo;
          let shown = 0;
          let footage: Awaited<ReturnType<typeof openFootage>> | null = null;
          try {
            footage = await openFootage(this.files.get(file.id)!);
            await scanFootage(footage, file.id, file.scannedTo, settings, finder, {
              signal,
              onTime: (time) => {
                reached = time;
                const now = performance.now();
                if (now - shown < 250) return;
                shown = now;
                const done = before + time - file.scannedTo;
                const elapsed = (now - began) / 1000;
                this.progress(stage, done, total, elapsed > 5 && done > 0 ? (elapsed / done) * (total - done) : undefined);
              },
              onSighting: (sighting) => this.keep(sighting),
              onDamage: (seconds) => {
                const current = this.get()?.files.find((f) => f.id === file.id);
                this.setFile(file.id, { unreadable: (current?.unreadable ?? 0) + seconds });
              },
            });
            this.setFile(file.id, { finished: true, scannedTo: file.duration });
          } catch (error) {
            this.setFile(file.id, { scannedTo: reached });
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
    this.set({ sightings: at < 0 ? [...sightings, sighting] : sightings.with(at, sighting) });
  }

  result(): CctvResult | null {
    const cctv = this.get();
    if (!cctv?.scannedAt) return null;
    const { settings, files, sightings, scannedAt } = cctv;
    return { settings, files, sightings, scannedAt };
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
