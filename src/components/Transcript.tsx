import { memo, useMemo, useState } from 'react';
import { CHECK_LABELS, linesToCheck, showConfidence, type CheckReason } from '../lib/confidence';
import { clock } from '../lib/format';
import type { Segment } from '../lib/types';

interface Props {
  segments: Segment[];
  time: number;
  canPlay: boolean;
  onPlay: (time: number) => void;
  onEdit: (id: string, text: string) => void;
}

export function Transcript({ segments, time, canPlay, onPlay, onEdit }: Props) {
  const current = segments.findLast((s) => s.start <= time + 0.05 && time < s.end)?.id;
  const reasons = useMemo(() => linesToCheck(segments), [segments]);
  const [onlyChecks, setOnlyChecks] = useState(false);
  const shown = onlyChecks && reasons.size > 0 ? segments.filter((s) => reasons.has(s.id)) : segments;
  return (
    <>
      {reasons.size > 0 && (
        <label className="check">
          <input type="checkbox" checked={onlyChecks} onChange={(event) => setOnlyChecks(event.target.checked)} />
          <span>
            Show only the lines to check first ({reasons.size} of {segments.length})
            <small>Other lines can still contain mistakes.</small>
          </span>
        </label>
      )}
      <ol className="lines" aria-label="Transcript lines">
        {shown.map((segment) => (
          <Line
            key={segment.id}
            segment={segment}
            reason={reasons.get(segment.id)}
            current={segment.id === current}
            canPlay={canPlay}
            onPlay={onPlay}
            onEdit={onEdit}
          />
        ))}
      </ol>
    </>
  );
}

const Line = memo(function Line({
  segment,
  reason,
  current,
  canPlay,
  onPlay,
  onEdit,
}: { segment: Segment; reason: CheckReason | undefined; current: boolean } & Pick<Props, 'canPlay' | 'onPlay' | 'onEdit'>) {
  const [draft, setDraft] = useState<string | null>(null);
  const at = clock(segment.start);

  if (draft !== null) {
    const finish = (save: boolean) => {
      if (save) onEdit(segment.id, draft.trim());
      setDraft(null);
    };
    return (
      <li className="editing">
        <textarea
          aria-label={`Edit the line at ${at}`}
          rows={Math.min(6, Math.ceil(draft.length / 60) + 1)}
          value={draft}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') finish(false);
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              finish(true);
            }
          }}
        />
        <div className="row">
          <button type="button" className="primary" onClick={() => finish(true)}>
            Save line
          </button>
          <button type="button" onClick={() => finish(false)}>
            Cancel edit
          </button>
        </div>
      </li>
    );
  }
  return (
    <li className={current ? 'current' : ''} aria-current={current || undefined}>
      <button type="button" className="line" disabled={!canPlay} onClick={() => onPlay(segment.start)}>
        <span className="time">{at}</span>
        <span>
          {reason && <small className="flag">{CHECK_LABELS[reason]}</small>}
          <span className="words" dir="auto">
            {segment.text || '(empty line)'}
          </span>
          {/* A score on repeated text is high, so showing it would mislead. */}
          {segment.confidence !== undefined && reason !== 'repeats' && <small>{showConfidence(segment.confidence)} confident</small>}
        </span>
      </button>
      <button type="button" className="quiet" aria-label={`Edit the line at ${at}`} onClick={() => setDraft(segment.text)}>
        {segment.edited ? 'Edited' : 'Edit'}
      </button>
    </li>
  );
});
