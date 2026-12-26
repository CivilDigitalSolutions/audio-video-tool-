import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { clock } from '../lib/format';
import type { Region } from '../lib/types';

interface Props {
  duration: number;
  peaks: number[] | null;
  regions: Region[];
  time: number;
  canSeek: boolean;
  onSeek: (time: number) => void;
}

const HEIGHT = 96;

export function Timeline({ duration, peaks, regions, time, canSeek, onSeek }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => {
      const width = element.clientWidth;
      const scale = devicePixelRatio || 1;
      element.width = width * scale;
      element.height = HEIGHT * scale;
      const context = element.getContext('2d')!;
      context.scale(scale, scale);
      const style = getComputedStyle(element);
      const colour = (name: string) => style.getPropertyValue(name).trim();
      const x = (seconds: number) => (seconds / duration) * width;

      context.fillStyle = colour('--speech-band');
      for (const r of regions) context.fillRect(x(r.start), 0, Math.max(1, x(r.end) - x(r.start)), HEIGHT);

      const bars = Math.floor(width / 3);
      let next = 0;
      for (let i = 0; i < bars; i++) {
        const at = ((i + 0.5) / bars) * duration;
        while (next < regions.length && regions[next]!.end < at) next++;
        const inSpeech = next < regions.length && regions[next]!.start <= at;
        const from = Math.floor((i / bars) * (peaks?.length ?? 0));
        const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * (peaks?.length ?? 0)));
        const peak = peaks ? Math.max(0, ...peaks.slice(from, to)) : 0;
        const height = Math.max(2, Math.sqrt(peak) * (HEIGHT - 12));
        context.fillStyle = colour(inSpeech ? '--speech' : '--wave');
        context.fillRect(i * 3, (HEIGHT - height) / 2, 2, height);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    const theme = matchMedia('(prefers-color-scheme: dark)');
    theme.addEventListener('change', draw);
    return () => {
      observer.disconnect();
      theme.removeEventListener('change', draw);
    };
  }, [duration, peaks, regions]);

  const seekTo = (event: PointerEvent<HTMLDivElement>) => {
    if (!canSeek || (event.type === 'pointermove' && event.buttons !== 1)) return;
    const box = event.currentTarget.getBoundingClientRect();
    onSeek(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * duration);
  };

  const keys = (event: KeyboardEvent) => {
    const moves: Record<string, number> = {
      ArrowLeft: time - 5,
      ArrowDown: time - 5,
      ArrowRight: time + 5,
      ArrowUp: time + 5,
      PageDown: time - 30,
      PageUp: time + 30,
      Home: 0,
      End: duration,
    };
    const target = moves[event.key];
    if (target === undefined || !canSeek) return;
    event.preventDefault();
    onSeek(Math.min(duration, Math.max(0, target)));
  };

  const speaking = regions.some((r) => r.start <= time && r.end >= time);
  return (
    <div>
      <div
        className="timeline"
        role="slider"
        tabIndex={0}
        aria-label="Playback position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={`${clock(time)} of ${clock(duration)}${speaking ? ', speech' : ''}`}
        aria-disabled={!canSeek}
        onPointerDown={seekTo}
        onPointerMove={seekTo}
        onKeyDown={keys}
      >
        <canvas ref={canvas} height={HEIGHT} aria-hidden="true" />
        <div className="playhead" style={{ left: `${duration > 0 ? Math.min(100, (time / duration) * 100) : 0}%` }} />
      </div>
      <div className="timeline-scale numbers" aria-hidden="true">
        <span>0:00</span>
        <span className="key">
          <span className="swatch" /> Speech
        </span>
        <span>{clock(duration)}</span>
      </div>
    </div>
  );
}
