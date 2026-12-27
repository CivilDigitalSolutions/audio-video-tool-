import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CctvPanel, CctvStart } from '../components/CctvPanel';
import { ConfidencePanel } from '../components/ConfidencePanel';
import { ExportPanel } from '../components/ExportPanel';
import { InputPanel } from '../components/InputPanel';
import { Player } from '../components/Player';
import { StoragePanel } from '../components/StoragePanel';
import { Timeline } from '../components/Timeline';
import { TranscribePanel } from '../components/TranscribePanel';
import { Card, Dialog, NoticeBox, Progress } from '../components/ui';
import { VideoPanel } from '../components/VideoPanel';
import type { Sensitivity } from '../engines/vad';
import type { VideoOptions } from '../engines/video';
import { isIos, limitsFor } from '../lib/capabilities';
import { clock, percent, spokenDuration } from '../lib/format';
import { totalSpeech } from '../lib/regions';
import { Privacy } from './Privacy';
import type { Controller } from './controller';
import { isInstalled, useInstallOffer } from './install';
import type { AppState } from './store';
import { applyUpdate, useUpdateReady } from './updates';

function useHash() {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener('hashchange', listener);
      return () => window.removeEventListener('hashchange', listener);
    },
    () => location.hash,
  );
}

export function App({ controller }: { controller: Controller }) {
  const state = useSyncExternalStore(controller.store.subscribe, controller.store.get);
  const privacy = useHash() === '#/privacy';
  const main = useRef<HTMLElement>(null);
  const busy = !!state.job;
  // Scanning can take hours, so do not let a stray click throw the results away.
  const unsaved = !!state.cctv?.scannedAt && state.savedId === null;

  useEffect(() => {
    document.title = privacy ? `Privacy, ${__APP_NAME__}` : __APP_NAME__;
    if (privacy) main.current?.querySelector('h1')?.focus();
  }, [privacy]);

  useEffect(() => {
    if (!busy && !unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy, unsaved]);

  // A file dropped outside the drop area would otherwise replace the page.
  useEffect(() => {
    const stop = (event: Event) => event.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  return (
    <>
      <a className="skip" href="#main" onClick={(event) => {
        event.preventDefault();
        main.current?.focus();
      }}>
        Skip to main content
      </a>
      <Header />
      <UpdateBanner busy={busy} />
      <main id="main" ref={main} tabIndex={-1}>
        {privacy && <Privacy />}
        {/* Hidden rather than removed, so reading the privacy page does not interrupt anything. */}
        <div hidden={privacy}>
          <Workspace state={state} controller={controller} />
        </div>
      </main>
      <footer>
        <a href="#/privacy">Privacy</a>
        <a href={`${import.meta.env.BASE_URL}licences.txt`}>Licences</a>
        <span>Everything runs on your device.</span>
      </footer>
    </>
  );
}

function Header() {
  const install = useInstallOffer();
  const showIosHelp = isIos(navigator) && !isInstalled();
  return (
    <header>
      <a href="#/" className="brand">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="32" height="32" />
        {__APP_NAME__}
      </a>
      {install && (
        <button type="button" onClick={install}>
          Install app
        </button>
      )}
      {showIosHelp && (
        <details>
          <summary>Install</summary>
          <p>
            Tap the Share button, then <strong>Add to Home Screen</strong>.
          </p>
        </details>
      )}
    </header>
  );
}

function UpdateBanner({ busy }: { busy: boolean }) {
  const ready = useUpdateReady();
  return (
    <div role="status">
      {ready && (
        <div className="update">
          <span>
            <strong>Update available.</strong> {busy ? 'You can update when this analysis finishes.' : 'Updating reloads the page, so export or save your results first.'}
          </span>
          <button type="button" disabled={busy} onClick={applyUpdate}>
            Update now
          </button>
        </div>
      )}
    </div>
  );
}

function Workspace({ state, controller }: { state: AppState; controller: Controller }) {
  const { media, cctv, job, notice, overLimit, device, regions, frames } = state;
  const player = useRef<HTMLMediaElement>(null);
  const [time, setTime] = useState(0);
  const [options, setOptions] = useState<VideoOptions>({ faces: false, objects: false, text: false, interval: 1 });

  const seek = useCallback((to: number) => {
    if (player.current) player.current.currentTime = to;
    setTime(to);
  }, []);
  const playFrom = useCallback(
    (from: number) => {
      seek(from);
      // Playback can be refused, for example by a phone in a call. The position is still right.
      player.current?.play().catch(() => {});
    },
    [seek],
  );
  const open = useCallback(
    (file: File) => {
      setTime(0);
      void controller.openFile(file);
    },
    [controller],
  );

  const limits = limitsFor(device ?? { mobile: true, memoryGb: null });
  return (
    <>
      {!media && !cctv && (
        <div className="intro">
          <h1>Turn recordings into text, privately</h1>
          <p>Find the speech in any audio or video, transcribe it and export it. It all happens on your own device.</p>
        </div>
      )}
      {!media && !cctv && <InputPanel busy={!!job} maxSeconds={limits.seconds} onFile={open} />}
      {!media && !cctv && <CctvStart busy={!!job} onFiles={(files) => void controller.cctv.add(files)} />}
      {cctv && <CctvHeader state={state} onClose={controller.close} />}
      {media && (
        <div className="file">
          <h1>{media.name}</h1>
          <p className="muted">
            {media.kind === 'video' ? 'Video' : 'Audio'}, {clock(media.duration)}
          </p>
          <button type="button" disabled={!!job} onClick={controller.close}>
            Open another
          </button>
        </div>
      )}
      <div className="sticky">
        {job && <Progress job={job} onCancel={controller.cancel} />}
        {notice && <NoticeBox notice={notice} onDismiss={controller.dismissNotice} />}
      </div>
      {cctv && <CctvPanel cctv={cctv} state={state} controller={controller} />}
      {media && (
        <>
          <Card title="Speech">
            <Player
              media={media}
              player={player}
              frames={frames}
              time={time}
              interval={options.interval}
              onTime={setTime}
              onAttach={(file) => void controller.attachMedia(file)}
            />
            {(state.hasAudio || regions) && (
              <>
                <Timeline
                  duration={media.duration}
                  peaks={state.peaks}
                  regions={regions ?? NO_REGIONS}
                  time={time}
                  canSeek={media.playable}
                  onSeek={seek}
                />
                <SpeechSummary state={state} controller={controller} />
              </>
            )}
            {!state.hasAudio && !regions && <p>This video has no sound to analyse.</p>}
          </Card>
          {(state.hasAudio || state.segments.length > 0) && (
            <TranscribePanel state={state} controller={controller} time={time} onPlay={playFrom} />
          )}
          {media.kind === 'video' && (
            <VideoPanel state={state} controller={controller} options={options} onOptions={setOptions} onPlay={playFrom} />
          )}
          {state.analysedAt && <ConfidencePanel state={state} />}
          {state.analysedAt && <ExportPanel state={state} controller={controller} />}
        </>
      )}
      <StoragePanel state={state} controller={controller} />
      {overLimit && (
        <Dialog
          title="This is a large file"
          confirm="Open it anyway"
          onConfirm={() => controller.confirmOverLimit(true)}
          onCancel={() => controller.confirmOverLimit(false)}
        >
          <p>{overLimit.reason}</p>
          <p>You could split it into shorter parts first, or use a computer with more memory.</p>
        </Dialog>
      )}
    </>
  );
}

function CctvHeader({ state, onClose }: { state: AppState; onClose: () => void }) {
  const [asking, setAsking] = useState(false);
  const unsaved = !!state.cctv?.scannedAt && state.savedId === null;
  return (
    <div className="file">
      <h1>CCTV scan</h1>
      <p className="muted">Find when people or objects appear in long recordings</p>
      <button type="button" disabled={!!state.job} onClick={() => (unsaved ? setAsking(true) : onClose())}>
        Close
      </button>
      {asking && (
        <Dialog title="Close without saving?" confirm="Close and lose the results" cancel="Keep open" danger onCancel={() => setAsking(false)} onConfirm={onClose}>
          <p>These results have not been saved on this device. You would need to scan the footage again.</p>
        </Dialog>
      )}
    </div>
  );
}

const NO_REGIONS: never[] = [];

function SpeechSummary({ state, controller }: { state: AppState; controller: Controller }) {
  const { regions, media, sensitivity, job } = state;
  const speech = totalSpeech(regions ?? []);
  return (
    <div className="fields">
      <p role="status" className="summary" data-testid="speech-summary">
        {regions === null
          ? ''
          : regions.length === 0
            ? 'No speech found.'
            : `${spokenDuration(speech)} of speech, ${percent(speech, media!.duration)}% of the recording, in ${regions.length} ${regions.length === 1 ? 'section' : 'sections'}.`}
      </p>
      {state.hasAudio && (
        <label>
          Sensitivity
          <select value={sensitivity} disabled={!!job} onChange={(event) => controller.setSensitivity(event.target.value as Sensitivity)}>
            <option value="low">Low, clear speech only</option>
            <option value="medium">Medium</option>
            <option value="high">High, quiet speech too</option>
          </select>
        </label>
      )}
      {state.hasAudio && regions === null && !job && (
        <button type="button" onClick={() => void controller.findSpeech()}>
          Find speech
        </button>
      )}
    </div>
  );
}
