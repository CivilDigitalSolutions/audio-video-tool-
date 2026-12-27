import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { CctvController } from '../app/cctv';
import type { Box, CctvFile } from '../lib/types';
import { Dialog } from './ui';

const SIDES = [
  { key: 'x', label: 'From left' },
  { key: 'y', label: 'From top' },
  { key: 'width', label: 'Width' },
  { key: 'height', label: 'Height' },
] as const;

const SMALLEST = 0.02;
const limit = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Keeps an area inside the picture and big enough to be useful. */
function tidy({ x, y, width, height }: Box): Box {
  const left = limit(x, 0, 1 - SMALLEST);
  const top = limit(y, 0, 1 - SMALLEST);
  return { x: left, y: top, width: limit(width, SMALLEST, 1 - left), height: limit(height, SMALLEST, 1 - top) };
}

interface Props {
  file: CctvFile;
  several: boolean;
  controller: CctvController;
  onClose: () => void;
}

/** Chooses part of the picture by dragging, or by typing numbers for anyone not using a pointer. */
export function AreaPicker({ file, several, controller, onClose }: Props) {
  const [picture, setPicture] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [area, setArea] = useState<Box>(file.area ?? { x: 0, y: 0, width: 1, height: 1 });
  const [everyFile, setEveryFile] = useState(false);
  const from = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    controller.picture(file.id, abort.signal).then(
      (found) => !abort.signal.aborted && (found ? setPicture(found) : setFailed(true)),
      () => !abort.signal.aborted && setFailed(true),
    );
    return () => abort.abort();
  }, [controller, file.id]);

  const at = (event: PointerEvent<HTMLDivElement>) => {
    const frame = event.currentTarget.getBoundingClientRect();
    return { x: limit((event.clientX - frame.left) / frame.width, 0, 1), y: limit((event.clientY - frame.top) / frame.height, 0, 1) };
  };
  const whole = area.width > 0.99 && area.height > 0.99;

  return (
    <Dialog
      title="Choose an area"
      confirm="Use this area"
      onCancel={onClose}
      onConfirm={() => {
        controller.setArea(file.id, whole ? null : area, everyFile);
        onClose();
      }}
    >
      <p>Drag over a door, gate or till. Only what is in that area will be listed.</p>
      {picture ? (
        <div
          className="area-picture"
          data-testid="area-picture"
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            from.current = at(event);
          }}
          onPointerMove={(event) => {
            const start = from.current;
            if (!start) return;
            const now = at(event);
            setArea(tidy({ x: Math.min(start.x, now.x), y: Math.min(start.y, now.y), width: Math.abs(now.x - start.x), height: Math.abs(now.y - start.y) }));
          }}
          onPointerUp={() => (from.current = null)}
          onPointerCancel={() => (from.current = null)}
        >
          <img src={picture} alt={`A picture from ${file.name}`} draggable={false} />
          <div
            className="area-box"
            style={{ left: `${area.x * 100}%`, top: `${area.y * 100}%`, width: `${area.width * 100}%`, height: `${area.height * 100}%` }}
          />
        </div>
      ) : (
        <p role="status">{failed ? 'The picture could not be shown. You can still type the area below.' : 'Getting a picture…'}</p>
      )}
      <div className="area-numbers">
        {SIDES.map(({ key, label }) => (
          <label key={key}>
            {label} (%)
            <input
              type="number"
              min={0}
              max={100}
              value={Math.round(area[key] * 100)}
              onChange={(event) => setArea(tidy({ ...area, [key]: Number(event.target.value) / 100 }))}
            />
          </label>
        ))}
      </div>
      {several && (
        <label className="check">
          <input type="checkbox" checked={everyFile} onChange={(event) => setEveryFile(event.target.checked)} />
          <span>Use for every file that has not been scanned</span>
        </label>
      )}
      <div className="row">
        <button type="button" disabled={whole} onClick={() => setArea({ x: 0, y: 0, width: 1, height: 1 })}>
          Whole picture
        </button>
      </div>
    </Dialog>
  );
}
