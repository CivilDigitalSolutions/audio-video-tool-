import { memo, useCallback, useRef, useState } from 'react';
import type { CctvState } from '../app/cctv';
import type { Controller } from '../app/controller';
import type { AppState, Notice } from '../app/store';
import { showConfidence } from '../lib/confidence';
import { downloadBlob } from '../lib/export';
import { CCTV_FORMATS, buildCctvExport, fileState, type CctvFormat } from '../lib/export/cctv';
import { clock, fileSize } from '../lib/format';
import { peopleSeen, realTime, sightingTimes } from '../lib/sightings';
import type { CctvFile, CctvSettings, Sighting } from '../lib/types';
import { Card, NoticeBox } from './ui';

function FilePicker({ label, primary, busy, onFiles }: { label: string; primary?: boolean; busy: boolean; onFiles: (files: File[]) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={picker}
        type="file"
        multiple
        accept="video/*,.mkv,.ts,.m2ts,.avi,.dav"
        className="sr-only"
        tabIndex={-1}
        aria-label="CCTV files"
        disabled={busy}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
      <button type="button" className={primary ? 'primary' : ''} disabled={busy} onClick={() => picker.current?.click()}>
        {label}
      </button>
    </>
  );
}

export function CctvStart({ busy, onFiles }: { busy: boolean; onFiles: (files: File[]) => void }) {
  return (
    <Card title="Scan CCTV footage">
      <p>Find when people appear in hours of footage, with a picture and time for each. It does not recognise who they are.</p>
      <div className="row">
        <FilePicker label="Choose CCTV files" busy={busy} onFiles={onFiles} />
      </div>
    </Card>
  );
}

export function CctvPanel({ cctv, state, controller }: { cctv: CctvState; state: AppState; controller: Controller }) {
  const { files, sightings, settings, urls, scannedAt } = cctv;
  const { job } = state;
  const [playing, setPlaying] = useState<{ fileId: string; time: number; turn: number } | null>(null);
  const player = useRef<HTMLDivElement>(null);
  const started = files.some((f) => f.scannedTo > 0);
  const waiting = files.filter((f) => !f.finished && !f.problem);
  const ready = waiting.some((f) => urls[f.id]);
  const missing = files.some((f) => !urls[f.id]);

  const play = useCallback((sighting: Sighting) => {
    // Two seconds early, to show the person arriving.
    setPlaying((last) => ({ fileId: sighting.fileId, time: Math.max(0, sighting.start - 2), turn: (last?.turn ?? 0) + 1 }));
    player.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const { removeSighting } = controller.cctv;
  const playingUrl = playing && urls[playing.fileId];

  return (
    <>
      <Card title="Footage">
        <p>The files are read a little at a time and never leave this device. Keep this tab open while scanning.</p>
        {missing && <p>The footage is not stored with saved results. Add the same files again to play them.</p>}
        <ul className="saved" aria-label="CCTV files to scan">
          {files.map((file) => (
            <FileRow key={file.id} file={file} busy={!!job} controller={controller} />
          ))}
        </ul>
        <div className="row">
          <FilePicker label="Add files" busy={!!job} onFiles={(chosen) => void controller.cctv.add(chosen)} />
        </div>
        <Settings settings={settings} disabled={!!job || started} onChange={controller.cctv.setSettings} />
        <div className="row">
          {(waiting.length > 0 || !started) && (
            <button type="button" className="primary" disabled={!!job || !ready} onClick={() => void controller.cctv.scan()}>
              {started ? 'Continue scanning' : 'Find people'}
            </button>
          )}
          {started && (
            <button type="button" disabled={!!job} onClick={controller.cctv.startAgain}>
              Clear results and change settings
            </button>
          )}
        </div>
      </Card>

      {(scannedAt || sightings.length > 0) && (
        <Card title="Sightings">
          <p role="status" data-testid="sighting-count">
            {job ? '' : sightings.length === 0 ? 'No people were found.' : `${sightings.length} ${sightings.length === 1 ? 'sighting' : 'sightings'} found.`}
          </p>
          <p className="muted">
            People can be missed, especially if they are far away, partly hidden or in the dark. A gap does not prove that nobody was there.
            The number of people is a guide, not a count.
          </p>
          <div ref={player}>
            {playing && playingUrl && (
              <Player key={playing.fileId} url={playingUrl} name={files.find((f) => f.id === playing.fileId)?.name ?? ''} time={playing.time} turn={playing.turn} />
            )}
          </div>
          {sightings.length > 0 && <Sightings busy={!!job} sightings={sightings} files={files} urls={urls} onPlay={play} onRemove={removeSighting} />}
        </Card>
      )}
      {scannedAt && <CctvExport state={state} controller={controller} />}
    </>
  );
}

function FileRow({ file, busy, controller }: { file: CctvFile; busy: boolean; controller: Controller }) {
  return (
    <li className="footage">
      <div>
        <strong>{file.name}</strong>
        <p className="muted">
          {file.duration > 0 && `${clock(file.duration)}, `}
          {fileSize(file.size)}
        </p>
        <p className={file.problem ? 'flag' : 'muted'}>{fileState(file)}</p>
      </div>
      {!file.problem && (
        <label>
          Recording started <small>(optional)</small>
          <input
            type="datetime-local"
            step="1"
            value={file.startedAt}
            aria-label={`When ${file.name} started recording`}
            onChange={(event) => controller.cctv.setStart(file.id, event.target.value)}
          />
        </label>
      )}
      <button type="button" className="quiet" disabled={busy} aria-label={`Remove ${file.name}`} onClick={() => controller.cctv.remove(file.id)}>
        Remove
      </button>
    </li>
  );
}

function Settings({ settings, disabled, onChange }: { settings: CctvSettings; disabled: boolean; onChange: (settings: CctvSettings) => void }) {
  return (
    <div className="fields">
      <label>
        Check a picture every
        <select value={settings.interval} disabled={disabled} onChange={(event) => onChange({ ...settings, interval: Number(event.target.value) })}>
          <option value={0.5}>half second, most thorough</option>
          <option value={1}>second</option>
          <option value={2}>2 seconds</option>
          <option value={5}>5 seconds, fastest</option>
        </select>
      </label>
      <label>
        Sensitivity
        <select
          value={settings.sensitivity}
          disabled={disabled}
          onChange={(event) => onChange({ ...settings, sensitivity: event.target.value as CctvSettings['sensitivity'] })}
        >
          <option value="normal">Normal</option>
          <option value="high">High, finds more but with more false alarms</option>
        </select>
      </label>
    </div>
  );
}

function Player({ url, name, time, turn }: { url: string; name: string; time: number; turn: number }) {
  const [failed, setFailed] = useState(false);
  const last = useRef(0);
  const start = (video: HTMLVideoElement) => {
    last.current = turn;
    video.currentTime = time;
    video.play().catch(() => {});
  };
  if (failed) {
    return <p>Your browser can scan this file but cannot play it. Open it in another player and go to {clock(time)}.</p>;
  }
  return (
    <div className="cctv-player">
      <video
        ref={(video) => {
          if (video && video.readyState > 0 && last.current !== turn) start(video);
        }}
        src={url}
        controls
        muted
        playsInline
        aria-label={`Player for ${name}`}
        onLoadedMetadata={(event) => start(event.currentTarget)}
        onError={() => setFailed(true)}
      />
      <p className="muted">{name}</p>
    </div>
  );
}

interface SightingsProps {
  busy: boolean;
  sightings: Sighting[];
  files: CctvFile[];
  urls: Record<string, string>;
  onPlay: (sighting: Sighting) => void;
  onRemove: (id: string) => void;
}

/** Kept from redrawing on every progress update, because there can be hundreds of pictures. */
const Sightings = memo(function Sightings({ busy, sightings, files, urls, onPlay, onRemove }: SightingsProps) {
  const byId = new Map(files.map((f) => [f.id, f]));
  return (
    <ol className="lines sightings" aria-label="Sightings">
      {sightings.map((s) => {
        const file = byId.get(s.fileId);
        const real = realTime(file, s.start);
        const times = sightingTimes(s);
        return (
          <li key={s.id}>
            <button type="button" className="line" disabled={!urls[s.fileId]} onClick={() => onPlay(s)}>
              {s.picture && <img src={s.picture} alt="" width="160" height="90" loading="lazy" decoding="async" />}
              <span>
                <span className="time">{times}</span>
                {real && <span className="words">{real}</span>}
                <span className="words">{peopleSeen(s)}</span>
                <small>
                  {showConfidence(s.confidence)} confident{files.length > 1 && file ? `, ${file.name}` : ''}
                </small>
              </span>
            </button>
            <button type="button" className="quiet" disabled={busy} aria-label={`Remove the sighting at ${times}`} onClick={() => onRemove(s.id)}>
              Remove
            </button>
          </li>
        );
      })}
    </ol>
  );
});

function CctvExport({ state, controller }: { state: AppState; controller: Controller }) {
  const [working, setWorking] = useState<CctvFormat | null>(null);
  const [error, setError] = useState<Notice | null>(null);
  const { job, savedId } = state;
  const run = async (format: CctvFormat) => {
    const result = controller.cctv.result();
    if (!result) return;
    setWorking(format);
    setError(null);
    try {
      downloadBlob(await buildCctvExport(result, format), `cctv-scan-${result.scannedAt.slice(0, 10)}.${format}`);
    } catch (failure) {
      console.error(failure);
      setError({ what: 'That file could not be created.', action: 'Try another format, or save the results on this device first.', tone: 'error' });
    }
    setWorking(null);
  };
  return (
    <Card title="Export and save">
      <p>Remove any false alarms from the list first. The PDF includes the pictures.</p>
      <div className="row" role="group" aria-label="Export formats">
        {CCTV_FORMATS.map(({ id, label }) => (
          <button key={id} type="button" disabled={!!job || !!working} onClick={() => void run(id)}>
            {label}
          </button>
        ))}
      </div>
      {error && <NoticeBox notice={error} />}
      <div className="row">
        <button type="button" className="primary" disabled={!!job || savedId !== null} onClick={() => void controller.save()}>
          {savedId ? 'Saved' : 'Save results on this device'}
        </button>
        <span className="muted">Saves the list and its pictures, not the footage.</span>
      </div>
      <p className="sr-only" role="status">
        {savedId ? 'Results saved on this device' : ''}
      </p>
    </Card>
  );
}
