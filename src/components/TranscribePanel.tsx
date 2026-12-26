import { useEffect, useState } from 'react';
import type { Controller } from '../app/controller';
import type { AppState } from '../app/store';
import { defaultModel, type ModelId } from '../lib/capabilities';
import { fileSize } from '../lib/format';
import { LANGUAGES } from '../lib/languages';
import { MODELS } from '../lib/models';
import { Transcript } from './Transcript';
import { Card, Dialog } from './ui';

const MODEL_IDS = ['tiny', 'base', 'small'] as const;
const MODEL_LABELS: Record<ModelId, string> = { tiny: 'Fastest', base: 'Balanced', small: 'Best, but slow' };

interface Props {
  state: AppState;
  controller: Controller;
  time: number;
  onPlay: (time: number) => void;
}

export function TranscribePanel({ state, controller, time, onPlay }: Props) {
  const { device, regions, segments, transcript, job, media, storageBytes } = state;
  const [chosen, setChosen] = useState<ModelId | null>(null);
  const [language, setLanguage] = useState('auto');
  const [asking, setAsking] = useState(false);
  const [downloaded, setDownloaded] = useState<Record<ModelId, boolean>>({ tiny: false, base: false, small: false });

  const model = chosen ?? (device ? defaultModel(device) : 'tiny');
  const { backend } = controller;

  useEffect(() => {
    let live = true;
    void Promise.all(MODEL_IDS.map(controller.isDownloaded))
      .then(([tiny, base, small]) => live && setDownloaded({ tiny: !!tiny, base: !!base, small: !!small }))
      .catch(() => {});
    return () => {
      live = false;
    };
    // Storage use changes when a model is downloaded or removed.
  }, [controller, storageBytes, device]);

  const run = () => {
    setAsking(false);
    void controller.transcribe(model, language === 'auto' ? null : language);
  };
  const press = async () => {
    if (await controller.isDownloaded(model).catch(() => false)) run();
    else setAsking(true);
  };

  const size = fileSize(MODELS[model].bytes[backend]);
  const running = job?.kind === 'transcribe';
  const noSpeech = regions !== null && regions.length === 0;

  return (
    <Card title="Transcript">
      {state.hasAudio && !noSpeech && (
        <div className="fields">
          <label>
            Accuracy
            <select value={model} disabled={!!job} onChange={(event) => setChosen(event.target.value as ModelId)}>
              {MODEL_IDS.map((id) => (
                <option key={id} value={id}>
                  {MODEL_LABELS[id]} ({MODELS[id].name}
                  {downloaded[id] ? ', downloaded)' : `, ${fileSize(MODELS[id].bytes[backend])} download)`}
                </option>
              ))}
            </select>
          </label>
          <label>
            Language spoken
            <select value={language} disabled={!!job} onChange={(event) => setLanguage(event.target.value)}>
              <option value="auto">Detect automatically</option>
              {LANGUAGES.map(({ code, name }) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="primary" disabled={!!job || !regions} onClick={() => void press()}>
            {segments.length > 0 ? 'Transcribe again' : 'Transcribe'}
          </button>
        </div>
      )}
      {state.hasAudio && backend === 'wasm' && !noSpeech && segments.length === 0 && !running && (
        <p className="muted">This browser cannot use the graphics chip, so transcription will take longer.</p>
      )}
      {noSpeech && (
        <p>
          <strong>No speech was found, so there is nothing to transcribe.</strong> If you can hear someone talking, set the
          sensitivity above to High.
        </p>
      )}
      {transcript && !running && segments.length === 0 && !noSpeech && <p>No words were recognised.</p>}
      {segments.length > 0 && (
        <>
          <p className="notice info">
            This transcript was made automatically and may contain mistakes. Check it against the recording.
          </p>
          {transcript && !running && (
            <p className="muted">
              {transcript.model}, {transcript.language}
              {transcript.languageDetected && ' (detected automatically)'}
            </p>
          )}
          <Transcript segments={segments} time={time} canPlay={!!media?.playable} onPlay={onPlay} onEdit={controller.editSegment} />
        </>
      )}
      {asking && (
        <Dialog title={`Download ${MODELS[model].name}?`} confirm={`Download ${size}`} onConfirm={run} onCancel={() => setAsking(false)}>
          <p>
            Transcription needs a speech model of about <strong>{size}</strong>. It is downloaded once from this site and kept on
            this device, so it also works offline afterwards.
          </p>
          <p>Your recording is not sent to anyone.</p>
        </Dialog>
      )}
    </Card>
  );
}
