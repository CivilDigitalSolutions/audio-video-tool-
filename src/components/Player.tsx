import { useRef, useState, type RefObject } from 'react';
import type { Media } from '../app/store';
import { showConfidence } from '../lib/confidence';
import type { VisionFrame } from '../lib/types';

interface Props {
  media: Media;
  player: RefObject<HTMLMediaElement | null>;
  frames: VisionFrame[];
  time: number;
  interval: number;
  onTime: (time: number) => void;
  onAttach: (file: File) => void;
}

export function Player({ media, player, frames, time, interval, onTime, onAttach }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [ratio, setRatio] = useState<number | null>(null);

  if (!media.url) {
    return (
      <div className="attach">
        <p>The original file is not stored with saved results. Open it again if you want to play it.</p>
        <input
          ref={picker}
          type="file"
          accept="audio/*,video/*"
          className="sr-only"
          tabIndex={-1}
          aria-label="Original file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onAttach(file);
          }}
        />
        <button type="button" onClick={() => picker.current?.click()}>
          Open the original file
        </button>
      </div>
    );
  }
  if (!media.playable) {
    return <p className="muted">Your browser can analyse this file but cannot play it. Clicking a line will not play the sound.</p>;
  }

  const shared = {
    src: media.url,
    controls: true,
    preload: 'auto' as const,
    onTimeUpdate: (event: { currentTarget: HTMLMediaElement }) => onTime(event.currentTarget.currentTime),
    onSeeked: (event: { currentTarget: HTMLMediaElement }) => onTime(event.currentTarget.currentTime),
  };
  if (media.kind === 'audio') {
    return <audio ref={player as RefObject<HTMLAudioElement>} aria-label={`Player for ${media.name}`} {...shared} />;
  }

  // Boxes belong to the frame that was checked, so they fade out before the next one is due.
  const shown = frames.findLast((frame) => frame.time <= time + 0.05 && time - frame.time < interval);
  return (
    <div className="video" style={ratio ? { aspectRatio: ratio, maxWidth: `calc(60vh * ${ratio})` } : undefined}>
      <video
        ref={player as RefObject<HTMLVideoElement>}
        aria-label={`Player for ${media.name}`}
        playsInline
        {...shared}
        onLoadedMetadata={(event) => {
          const { videoWidth, videoHeight } = event.currentTarget;
          if (videoWidth > 0) setRatio(videoWidth / videoHeight);
        }}
      />
      <div className="boxes" aria-hidden="true">
        {shown?.detections.map((d, index) => (
          <div
            key={index}
            className={`box ${d.kind}`}
            style={{ left: `${d.box.x * 100}%`, top: `${d.box.y * 100}%`, width: `${d.box.width * 100}%`, height: `${d.box.height * 100}%` }}
          >
            <span>
              {d.label} {showConfidence(d.score)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
