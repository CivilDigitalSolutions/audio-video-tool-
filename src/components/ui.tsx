import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Job, Notice } from '../app/store';
import { fileSize, percent, roughTime } from '../lib/format';

export function Card({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section className={`card ${className}`} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

export function NoticeBox({ notice, onDismiss }: { notice: Notice; onDismiss?: () => void }) {
  return (
    <div className={`notice ${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
      <p>
        <strong>{notice.what}</strong> {notice.action}
      </p>
      {onDismiss && (
        <button type="button" className="quiet" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </div>
  );
}

export function Progress({ job, onCancel }: { job: Job; onCancel: () => void }) {
  const known = job.total > 0;
  const value = percent(job.done, job.total);
  const detail = !known ? '' : job.bytes ? `${fileSize(job.done)} of ${fileSize(job.total)}` : `${value}%${job.secondsLeft === undefined ? '' : `, ${roughTime(job.secondsLeft)} left`}`;
  // Announcing every step would flood a screen reader, so speak at each stage and each quarter.
  const spoken = `${job.stage}${known ? `, ${Math.floor(value / 25) * 25}%` : ''}`;
  return (
    <div className="progress" data-testid="progress">
      <div className="progress-text">
        <span>{job.stage}…</span>
        <span className="numbers">{detail}</span>
      </div>
      <progress aria-label={job.stage} max={100} value={known ? value : undefined} />
      <p className="sr-only" role="status">
        {spoken}
      </p>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

interface DialogProps {
  title: string;
  children: ReactNode;
  confirm: string;
  cancel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The native dialog element traps focus, closes on Escape and returns focus afterwards. */
export function Dialog({ title, children, confirm, cancel = 'Cancel', danger, onConfirm, onCancel }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // A layout effect, so the dialog closes while it is still in the page. Otherwise the browser
  // cannot return focus to the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children}
      <div className="row">
        <button type="button" className={danger ? 'danger' : 'primary'} onClick={onConfirm}>
          {confirm}
        </button>
        <button type="button" onClick={onCancel}>
          {cancel}
        </button>
      </div>
    </dialog>
  );
}
