import { memo, useCallback, useMemo, useRef, useState } from 'react';
import type { CctvController, CctvState } from '../app/cctv';
import type { Controller } from '../app/controller';
import type { AppState, Notice } from '../app/store';
import { showConfidence } from '../lib/confidence';
import { downloadBlob } from '../lib/export';
import { CCTV_FORMATS, buildCctvExport, fileState, type CctvFormat } from '../lib/export/cctv';
import { clock, fileSize } from '../lib/format';
import { DECISIONS, DECISION_LABELS, NO_FILTER, applyFilter, describeArea } from '../lib/review';
import { OBJECT_GROUPS, objectName, objectNames, soughtAfter } from '../lib/objects';
import { realTime, sightingTimes, whatSeen } from '../lib/sightings';
import type { CctvFile, CctvSettings, LogEntry, ReviewFilter, Sighting } from '../lib/types';
import { AreaPicker } from './AreaPicker';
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
      <p>Find when people or objects, such as cars and bags, appear in hours of footage, with a picture and time for each. It does not recognise who anyone is.</p>
      <div className="row">
        <FilePicker label="Choose CCTV files" busy={busy} onFiles={onFiles} />
      </div>
    </Card>
  );
}

export function CctvPanel({ cctv, state, controller }: { cctv: CctvState; state: AppState; controller: Controller }) {
  const { files, sightings, settings, urls, scannedAt, filter, reviewer, log } = cctv;
  const { job } = state;
  const [playing, setPlaying] = useState<{ fileId: string; time: number; turn: number } | null>(null);
  const player = useRef<HTMLDivElement>(null);
  const [large, setLarge] = useState(false);
  const { shown, unknownTime } = useMemo(() => applyFilter(sightings, files, filter), [sightings, files, filter]);
  const reviewed = sightings.filter((s) => s.review?.decision).length;
  const started = files.some((f) => f.scannedTo > 0);
  const waiting = files.filter((f) => !f.finished && !f.problem);
  const ready = waiting.some((f) => urls[f.id]);
  const missing = files.some((f) => !urls[f.id]);

  const play = useCallback((sighting: Sighting) => {
    // Two seconds early, to show the arrival.
    setPlaying((last) => ({ fileId: sighting.fileId, time: Math.max(0, sighting.start - 2), turn: (last?.turn ?? 0) + 1 }));
    player.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const playingUrl = playing && urls[playing.fileId];

  return (
    <>
      <Card title="Footage">
        <p>The files are read a little at a time and never leave this device. Keep this tab open while scanning.</p>
        {missing && <p>The footage is not stored with saved results. Add the same files again to play them.</p>}
        <ul className="saved" aria-label="CCTV files to scan">
          {files.map((file) => (
            <FileRow key={file.id} file={file} busy={!!job} several={files.length > 1} controller={controller.cctv} />
          ))}
        </ul>
        <div className="row">
          <FilePicker label="Add files" busy={!!job} onFiles={(chosen) => void controller.cctv.add(chosen)} />
        </div>
        <LookFor chosen={settings.lookFor} disabled={!!job || started} onChange={(lookFor) => controller.cctv.setSettings({ ...settings, lookFor })} />
        <Settings settings={settings} disabled={!!job || started} onChange={controller.cctv.setSettings} />
        <div className="row">
          {(waiting.length > 0 || !started) && (
            <button type="button" className="primary" disabled={!!job || !ready || settings.lookFor.length === 0} onClick={() => void controller.cctv.scan()}>
              {started ? 'Continue scanning' : `Find ${soughtAfter(settings.lookFor)}`}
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
            {job ? '' : sightings.length === 0 ? `No ${soughtAfter(settings.lookFor).replace(' and ', ' or ')} were found.` : `${sightings.length} ${sightings.length === 1 ? 'sighting' : 'sightings'} found.`}
          </p>
          <p className="muted">
            People and objects can be missed, especially if they are small, far away, partly hidden or in the dark. A gap does not prove that
            nothing was there. The numbers are a guide, not a count.
          </p>
          <div ref={player}>
            {playing && playingUrl && (
              <Player key={playing.fileId} url={playingUrl} name={files.find((f) => f.id === playing.fileId)?.name ?? ''} time={playing.time} turn={playing.turn} />
            )}
          </div>
          {sightings.length > 0 && (
            <>
              <div className="fields">
                <label>
                  Reviewer’s name
                  <input type="text" maxLength={100} value={reviewer} autoComplete="name" onChange={(event) => controller.cctv.setReviewer(event.target.value)} />
                </label>
                <p className="summary muted">Shown beside each decision. The app does not check who you are.</p>
              </div>
              <Filters filter={filter} labels={settings.lookFor} onChange={controller.cctv.setFilter} />
              <div className="row">
                <p role="status" className="summary" data-testid="shown-count">
                  Showing {shown.length} of {sightings.length}. {reviewed} reviewed.
                </p>
                {filter !== NO_FILTER && (
                  <button type="button" className="quiet" onClick={() => controller.cctv.setFilter(NO_FILTER)}>
                    Show everything
                  </button>
                )}
                <button type="button" aria-pressed={large} onClick={() => setLarge(!large)}>
                  Contact sheet
                </button>
              </div>
              {unknownTime > 0 && (
                <p className="flag">
                  {unknownTime} {unknownTime === 1 ? 'sighting is' : 'sightings are'} hidden because the file has no start time. Enter when it started
                  recording, above.
                </p>
              )}
              {shown.length > 0 && (
                <Sightings busy={!!job} large={large} sightings={shown} files={files} urls={urls} controller={controller.cctv} onPlay={play} />
              )}
            </>
          )}
        </Card>
      )}
      {scannedAt && <CctvExport state={state} controller={controller} />}
      {log.length > 0 && (
        <Card title="Record">
          <ReviewLog log={log} />
        </Card>
      )}
    </>
  );
}

function FileRow({ file, busy, several, controller }: { file: CctvFile; busy: boolean; several: boolean; controller: CctvController }) {
  const [choosing, setChoosing] = useState(false);
  return (
    <li className="footage">
      <div>
        <strong>{file.name}</strong>
        <p className="muted">
          {file.duration > 0 && `${clock(file.duration)}, `}
          {fileSize(file.size)}
        </p>
        <p className={file.problem ? 'flag' : 'muted'}>{fileState(file)}</p>
        {!file.problem && <p className="muted">Area: {describeArea(file.area)}</p>}
        {file.sha256 && <p className="muted code">SHA-256 {file.sha256}</p>}
      </div>
      {!file.problem && (
        <label>
          Recording started <small>(optional)</small>
          <input
            type="datetime-local"
            step="1"
            value={file.startedAt}
            aria-label={`When ${file.name} started recording`}
            onChange={(event) => controller.setStart(file.id, event.target.value)}
          />
        </label>
      )}
      {!file.problem && file.scannedTo === 0 && (
        <button type="button" disabled={busy} aria-label={`Choose an area in ${file.name}`} onClick={() => setChoosing(true)}>
          Choose area
        </button>
      )}
      {choosing && <AreaPicker file={file} several={several} controller={controller} onClose={() => setChoosing(false)} />}
      <button type="button" className="quiet" disabled={busy} aria-label={`Remove ${file.name}`} onClick={() => controller.remove(file.id)}>
        Remove
      </button>
    </li>
  );
}

/** Ticks for what to look for. Closed at first, because most scans are for people. */
function LookFor({ chosen, disabled, onChange }: { chosen: string[]; disabled: boolean; onChange: (chosen: string[]) => void }) {
  return (
    <details className="look-for">
      <summary>Look for: {objectNames(chosen) || 'nothing chosen'}</summary>
      <p className="muted">Objects are harder to find than people, so many are missed, above all small ones, and some are named wrongly. Choosing any object makes the scan slower and needs a 42 MB download the first time.</p>
      <div className="look-groups">
        {OBJECT_GROUPS.map(({ name, items }) => (
          <fieldset key={name} disabled={disabled}>
            <legend>{name}</legend>
            {items.map(({ id, label }) => (
              <label key={id} className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(id)}
                  onChange={(event) => onChange(event.target.checked ? [...chosen, id] : chosen.filter((c) => c !== id))}
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </details>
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
      <label className="check whole">
        <input
          type="checkbox"
          checked={settings.fingerprints}
          disabled={disabled}
          onChange={(event) => onChange({ ...settings, fingerprints: event.target.checked })}
        />
        <span>
          Make a fingerprint of each file first <small>A SHA-256 code for the report, which shows later whether the file has changed.</small>
        </span>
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
  large: boolean;
  sightings: Sighting[];
  files: CctvFile[];
  urls: Record<string, string>;
  controller: CctvController;
  onPlay: (sighting: Sighting) => void;
}

/** Kept from redrawing on every progress update, because there can be hundreds of pictures. */
const Sightings = memo(function Sightings({ busy, large, sightings, files, urls, controller, onPlay }: SightingsProps) {
  const byId = new Map(files.map((f) => [f.id, f]));
  return (
    <ol className={`lines sightings ${large ? 'sheet' : ''}`} aria-label="Sightings">
      {sightings.map((s) => {
        const file = byId.get(s.fileId);
        const real = realTime(file, s.start);
        const times = sightingTimes(s);
        const { decision = null, note = '', who = '', at = '' } = s.review ?? {};
        return (
          <li key={s.id} data-decision={decision ?? 'open'}>
            <button type="button" className="line" disabled={!urls[s.fileId]} onClick={() => onPlay(s)}>
              {s.picture && <img src={s.picture} alt="" width="640" height="360" loading="lazy" decoding="async" />}
              <span>
                <span className="time">{times}</span>
                {real && <span className="words">{real}</span>}
                <span className="words">{whatSeen(s)}</span>
                <small>
                  {showConfidence(s.confidence)} confident{files.length > 1 && file ? `, ${file.name}` : ''}
                </small>
              </span>
            </button>
            <div className="review" role="group" aria-label={`Review of ${times}${files.length > 1 && file ? `, ${file.name}` : ''}`}>
              <div className="row">
                {DECISIONS.map((id) => (
                  <button key={id} type="button" aria-pressed={decision === id} onClick={() => controller.review(s.id, { decision: decision === id ? null : id })}>
                    {DECISION_LABELS[id]}
                  </button>
                ))}
                <button type="button" className="quiet" disabled={busy || !urls[s.fileId]} onClick={() => void controller.saveClip(s.id)}>
                  Save clip
                </button>
              </div>
              <input
                type="text"
                aria-label="Note"
                placeholder="Add a note"
                maxLength={500}
                key={note}
                defaultValue={note}
                onBlur={(event) => controller.review(s.id, { note: event.target.value.trim() })}
                onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              />
              {at && (
                <small>
                  Reviewed {new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                  {who && ` by ${who}`}
                </small>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
});

function Filters({ filter, labels, onChange }: { filter: ReviewFilter; labels: string[]; onChange: (filter: ReviewFilter) => void }) {
  return (
    <div className="fields">
      {labels.length > 1 && (
        <label>
          Type
          <select value={filter.label} onChange={(event) => onChange({ ...filter, label: event.target.value })}>
            <option value="all">Everything</option>
            {labels.map((id) => (
              <option key={id} value={id}>
                {objectName(id)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Show
        <select value={filter.decision} onChange={(event) => onChange({ ...filter, decision: event.target.value as ReviewFilter['decision'] })}>
          <option value="all">All sightings</option>
          <option value="open">Not reviewed yet</option>
          {DECISIONS.map((id) => (
            <option key={id} value={id}>
              {DECISION_LABELS[id]}
            </option>
          ))}
        </select>
      </label>
      <label>
        From, on the recorder’s clock
        <input type="time" value={filter.from} onChange={(event) => onChange({ ...filter, from: event.target.value })} />
      </label>
      <label>
        To, on the recorder’s clock
        <input type="time" value={filter.to} onChange={(event) => onChange({ ...filter, to: event.target.value })} />
      </label>
    </div>
  );
}

function ReviewLog({ log }: { log: LogEntry[] }) {
  return (
    <details>
      <summary>Review log, {log.length} {log.length === 1 ? 'entry' : 'entries'}</summary>
      <ol className="lines log" aria-label="Review log">
        {log.map((entry, index) => (
          <li key={index}>
            <span>
              <strong>{entry.action}</strong>
              {entry.detail && `: ${entry.detail}`}
              <small>
                {new Date(entry.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' })}, {entry.who || 'no name given'}
              </small>
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function CctvExport({ state, controller }: { state: AppState; controller: Controller }) {
  const [working, setWorking] = useState<CctvFormat | null>(null);
  const [error, setError] = useState<Notice | null>(null);
  const { job, savedId } = state;
  const run = async (format: CctvFormat) => {
    const report = controller.cctv.report(CCTV_FORMATS.find((f) => f.id === format)!.label);
    if (!report) return;
    setWorking(format);
    setError(null);
    try {
      downloadBlob(await buildCctvExport(report, format), `cctv-scan-${report.result.scannedAt.slice(0, 10)}.${format}`);
    } catch (failure) {
      console.error(failure);
      setError({ what: 'That file could not be created.', action: 'Try another format, or save the results on this device first.', tone: 'error' });
    }
    setWorking(null);
  };
  return (
    <Card title="Export and save">
      <p>Exports hold the sightings shown above, with the decisions, notes, file fingerprints and review log. The PDF includes the pictures.</p>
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
