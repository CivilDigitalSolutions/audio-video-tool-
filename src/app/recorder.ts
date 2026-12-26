import { useCallback, useEffect, useRef, useState } from 'react';
import { makeSeekable } from '../lib/decode';
import type { Notice } from './store';

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];

function micError(error: unknown): Notice {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') {
    return {
      what: 'The microphone is blocked for this site.',
      action: 'Allow the microphone in your browser’s site settings, then press Record again.',
      tone: 'error',
    };
  }
  if (name === 'NotFoundError') {
    return { what: 'No microphone was found.', action: 'Connect a microphone, then press Record again.', tone: 'error' };
  }
  return { what: 'Recording could not start.', action: 'Close other apps that use the microphone, then try again.', tone: 'error' };
}

export function useRecorder(maxSeconds: number, onFile: (file: File) => void) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'finishing'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<Notice | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop();
  }, []);

  useEffect(() => {
    if (state !== 'recording') return;
    const started = performance.now();
    const timer = setInterval(() => {
      const seconds = (performance.now() - started) / 1000;
      setElapsed(seconds);
      if (seconds >= maxSeconds) stop();
    }, 250);
    return () => clearInterval(timer);
  }, [state, maxSeconds, stop]);

  // Leaving the page must turn the microphone off.
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((track) => track.stop()), []);

  const start = async () => {
    setError(null);
    setElapsed(0);
    setState('starting');
    try {
      if (!navigator.mediaDevices || !('MediaRecorder' in window)) throw new Error('Recording is not supported');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = TYPES.find((type) => MediaRecorder.isTypeSupported(type));
      const active = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      const parts: Blob[] = [];
      active.ondataavailable = (event) => parts.push(event.data);
      active.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        recorder.current = null;
        setState('finishing');
        const recording = await makeSeekable(new Blob(parts, { type: active.mimeType }));
        const extension = recording.type.includes('mp4') ? 'm4a' : 'webm';
        const stamp = new Date().toLocaleString('sv-SE').replace(' ', ' at ').replaceAll(':', '.');
        setState('idle');
        onFile(new File([recording], `Recording ${stamp}.${extension}`, { type: recording.type }));
      };
      recorder.current = active;
      active.start(1000);
      setState('recording');
    } catch (failure) {
      setState('idle');
      setError(micError(failure));
    }
  };

  return { state, elapsed, error, start, stop };
}
