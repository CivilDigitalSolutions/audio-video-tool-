import type { Controller } from '../app/controller';
import type { AppState } from '../app/store';
import type { VideoOptions } from '../engines/video';
import { showConfidence } from '../lib/confidence';
import { describeFrame } from '../lib/export/shared';
import { clock } from '../lib/format';
import { Card } from './ui';

interface Props {
  state: AppState;
  controller: Controller;
  options: VideoOptions;
  onOptions: (options: VideoOptions) => void;
  onPlay: (time: number) => void;
}

const DETECTORS = [
  { key: 'faces', label: 'Faces', hint: 'Shows where faces are. It does not recognise who they are. 11 MB, first time only.' },
  { key: 'objects', label: 'Common objects', hint: 'Such as people, cars, chairs and laptops. 42 MB, first time only.' },
  { key: 'text', label: 'On-screen text', hint: 'Reads English text. This is the slowest check. 7 MB, first time only.' },
] as const;

export function VideoPanel({ state, controller, options, onOptions, onPlay }: Props) {
  const { media, job, frames, screenText, videoChecked } = state;
  const canPlay = !!media?.playable;
  const none = !options.faces && !options.objects && !options.text;
  const found = frames.length + screenText.length > 0;

  return (
    <Card title="Video">
      {canPlay ? (
        <>
          <fieldset disabled={!!job}>
            <legend>Look for</legend>
            {DETECTORS.map(({ key, label, hint }) => (
              <label key={key} className="check">
                <input
                  type="checkbox"
                  checked={options[key]}
                  onChange={(event) => onOptions({ ...options, [key]: event.target.checked })}
                />
                <span>
                  {label} <small>{hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="fields">
            <label>
              Check a frame every
              <select
                value={options.interval}
                disabled={!!job}
                onChange={(event) => onOptions({ ...options, interval: Number(event.target.value) })}
              >
                <option value={0.5}>half second</option>
                <option value={1}>second</option>
                <option value={2}>2 seconds</option>
                <option value={5}>5 seconds</option>
                <option value={10}>10 seconds</option>
                <option value={30}>30 seconds</option>
              </select>
            </label>
            <button type="button" className="primary" disabled={!!job || none} onClick={() => void controller.analyseVideo(options)}>
              Check the video
            </button>
          </div>
        </>
      ) : (
        !found && <p className="muted">Your browser cannot show the pictures in this video, so it cannot check them.</p>
      )}
      {videoChecked && !found && <p>Nothing was found in the frames that were checked.</p>}
      {frames.length > 0 && (
        <Results title="Faces and objects" rows={frames.map((f) => ({ time: f.time, text: describeFrame(f) }))} canPlay={canPlay} onPlay={onPlay} />
      )}
      {screenText.length > 0 && <Results title="On-screen text" rows={screenText.map((t) => ({ ...t, note: `${showConfidence(t.confidence)} confident` }))} canPlay={canPlay} onPlay={onPlay} />}
    </Card>
  );
}

interface ResultsProps {
  title: string;
  rows: { time: number; text: string; note?: string }[];
  canPlay: boolean;
  onPlay: (time: number) => void;
}

function Results({ title, rows, canPlay, onPlay }: ResultsProps) {
  return (
    <>
      <h3>{title}</h3>
      <ol className="lines" aria-label={title}>
        {rows.map((row) => (
          <li key={row.time}>
            <button type="button" className="line" disabled={!canPlay} onClick={() => onPlay(row.time)}>
              <span className="time">{clock(row.time)}</span>
              <span className="pre">
                {row.text}
                {row.note && <small>{row.note}</small>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}
