import { useState } from 'react';
import type { Controller } from '../app/controller';
import type { AppState, Notice } from '../app/store';
import { EXPORT_FORMATS, buildExport, downloadBlob, exportName, type ExportFormat } from '../lib/export';
import { Card, NoticeBox } from './ui';

export function ExportPanel({ state, controller }: { state: AppState; controller: Controller }) {
  const [working, setWorking] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<Notice | null>(null);
  const { job, savedId, segments } = state;

  const run = async (format: ExportFormat) => {
    const result = controller.result();
    if (!result) return;
    setWorking(format);
    setError(null);
    try {
      downloadBlob(await buildExport(result, format), exportName(result.fileName, format));
    } catch (failure) {
      console.error(failure);
      setError({ what: 'That file could not be created.', action: 'Try another format, or reload the page and try again.', tone: 'error' });
    }
    setWorking(null);
  };

  return (
    <Card title="Export and save">
      <p>Exports include any lines you have edited. They are made on this device.</p>
      <div className="row" role="group" aria-label="Export formats">
        {EXPORT_FORMATS.map(({ id, label, needsTranscript }) => (
          <button key={id} type="button" disabled={!!job || !!working || (needsTranscript && segments.length === 0)} onClick={() => void run(id)}>
            {label}
          </button>
        ))}
      </div>
      {error && <NoticeBox notice={error} />}
      <div className="row">
        <button type="button" className="primary" disabled={!!job || savedId !== null} onClick={() => void controller.save()}>
          {savedId ? 'Saved' : 'Save results on this device'}
        </button>
        <span className="muted">Saves the results only, not the recording.</span>
      </div>
      <p className="sr-only" role="status">
        {savedId ? 'Results saved on this device' : ''}
      </p>
    </Card>
  );
}
