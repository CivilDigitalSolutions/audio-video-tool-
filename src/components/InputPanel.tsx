import { useRef, useState, type DragEvent } from 'react';
import { useRecorder } from '../app/recorder';
import { clock, spokenDuration } from '../lib/format';
import { Card, NoticeBox } from './ui';

interface Props {
  busy: boolean;
  maxSeconds: number;
  onFile: (file: File) => void;
}

export function InputPanel({ busy, maxSeconds, onFile }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const recorder = useRecorder(maxSeconds, onFile);
  const recording = recorder.state === 'recording';
  const blocked = busy || recorder.state !== 'idle';

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file && !blocked) onFile(file);
  };

  return (
    <Card title="Open a recording">
      <div
        className={`drop ${over ? 'over' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <input
          ref={picker}
          type="file"
          accept="audio/*,video/*,.mkv,.m4a,.opus"
          className="sr-only"
          tabIndex={-1}
          aria-label="Audio or video file"
          disabled={blocked}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onFile(file);
          }}
        />
        <div className="row">
          <button type="button" className="primary" disabled={blocked} onClick={() => picker.current?.click()}>
            Choose a file
          </button>
          {recording ? (
            <button type="button" className="danger" onClick={recorder.stop}>
              Stop recording
            </button>
          ) : (
            <button type="button" disabled={blocked} onClick={() => void recorder.start()}>
              Record from microphone
            </button>
          )}
        </div>
        {recording ? (
          <p className="recording">
            <span className="dot" aria-hidden="true" /> Recording <span className="numbers">{clock(recorder.elapsed)}</span>
            <span className="muted"> (stops at {spokenDuration(maxSeconds)})</span>
          </p>
        ) : (
          <p className="muted wide-only">You can also drop an audio or video file here.</p>
        )}
        <p className="sr-only" role="status">
          {recording ? 'Recording started' : recorder.state === 'finishing' ? 'Recording finished' : ''}
        </p>
      </div>
      <p>
        <strong>Your files stay on this device.</strong> Nothing you open or record is uploaded.
      </p>
      {recorder.error && <NoticeBox notice={recorder.error} />}
    </Card>
  );
}
