import { useState } from 'react';
import type { Controller } from '../app/controller';
import type { AppState } from '../app/store';
import { clock, fileSize } from '../lib/format';
import { Card, Dialog } from './ui';

export function StoragePanel({ state, controller }: { state: AppState; controller: Controller }) {
  const { saved, storageBytes, job } = state;
  const [asking, setAsking] = useState<'results' | 'models' | null>(null);
  return (
    <Card title="Saved on this device">
      {saved.length === 0 ? (
        <p>No saved results.</p>
      ) : (
        <ul className="saved" aria-label="Saved results">
          {saved.map((item) => (
            <li key={item.id}>
              <button type="button" className="line" disabled={!!job} onClick={() => controller.openSaved(item)}>
                <span>{item.fileName}</span>
                <span className="muted">
                  {clock(item.duration)}, {new Date(item.analysedAt).toLocaleDateString('en-GB', { dateStyle: 'medium' })}
                </span>
              </button>
              <button type="button" className="quiet" aria-label={`Delete ${item.fileName}`} onClick={() => void controller.deleteSaved(item.id)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {storageBytes !== null && (
        <p className="muted">
          Storage used, including the app and models: <span data-testid="storage">{fileSize(storageBytes)}</span>
        </p>
      )}
      <div className="row">
        <button type="button" disabled={saved.length === 0} onClick={() => setAsking('results')}>
          Delete all saved data
        </button>
        <button type="button" disabled={!!job} onClick={() => setAsking('models')}>
          Remove downloaded models
        </button>
      </div>
      {asking === 'results' && (
        <Dialog
          title="Delete all saved data?"
          confirm="Delete all"
          danger
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            void controller.deleteAllSaved();
          }}
        >
          <p>
            This deletes {saved.length === 1 ? 'your 1 saved result' : `all ${saved.length} of your saved results`} from this device. It
            cannot be undone.
          </p>
        </Dialog>
      )}
      {asking === 'models' && (
        <Dialog
          title="Remove downloaded models?"
          confirm="Remove models"
          danger
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null);
            void controller.removeModels();
          }}
        >
          <p>This frees storage. You will need an internet connection to download them again before your next analysis.</p>
        </Dialog>
      )}
    </Card>
  );
}
