import { Message, NonRealTimeVAD } from '@ricky0123/vad-web';
import { serve } from '../engines/protocol';
import { SAMPLE_RATE, type Region } from '../lib/types';

export interface VadPayload {
  pcm: Int16Array;
  /** Folder holding the model and ONNX Runtime files. */
  base: string;
  positiveSpeechThreshold: number;
  negativeSpeechThreshold: number;
  minSpeechMs: number;
  /** A region is kept only if its most speech-like moment scores at least this. */
  confirmThreshold: number;
}

/** Silence that ends a region. Shorter pauses stay inside it. */
const REDEMPTION_MS = 700;
/** The detector scores 1536 samples at a time. */
const FRAME_MS = 1536 / (SAMPLE_RATE / 1000);
/** Kept around each region so quiet first and last sounds are not cut off. */
const PAD_SECONDS = 0.25;

serve<VadPayload, Region, Region[]>(async (payload, { progress, partial }) => {
  const { pcm, base } = payload;
  progress('Loading the speech detector', 0, 0);
  const vad = await NonRealTimeVAD.new({
    modelURL: `${base}silero_vad_legacy.onnx`,
    modelFetcher: async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Speech model not available (${response.status})`);
      return response.arrayBuffer();
    },
    ortConfig: (ort) => {
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = base;
      ort.env.logLevel = 'error';
    },
    positiveSpeechThreshold: payload.positiveSpeechThreshold,
    negativeSpeechThreshold: payload.negativeSpeechThreshold,
    minSpeechMs: payload.minSpeechMs,
    redemptionMs: REDEMPTION_MS,
    preSpeechPadMs: 0,
  });

  // Instruments can pass the threshold for a moment without ever looking much like speech, while
  // real speech scores close to 1 at some point. So remember the best score in each region. This
  // rejects some music, not all of it: see "Music" in DECISIONS.md.
  let best = 0;
  /** The speech score of every frame so far. */
  const scores: number[] = [];
  const { process } = vad.frameProcessor;
  vad.frameProcessor.process = (frame, handleEvent) =>
    process(frame, (event) => {
      if (event.msg === Message.FrameProcessed) {
        best = Math.max(best, event.probs.isSpeech);
        scores.push(event.probs.isSpeech);
      }
      handleEvent(event);
    });

  // The library only loops over its input, so converting as it goes avoids a second copy of the
  // whole recording. Trailing silence lets it close a region that runs to the end of the file.
  let position = 0;
  const step = SAMPLE_RATE * 5;
  function* samples() {
    for (; position < pcm.length; position++) {
      if (position % step === 0) progress('Finding speech', position, pcm.length);
      yield pcm[position]! / 0x8000;
    }
    for (let i = 0; i < SAMPLE_RATE; i++) yield 0;
  }

  const duration = pcm.length / SAMPLE_RATE;
  const regions: Region[] = [];
  for await (const speech of vad.run(samples() as unknown as Float32Array, SAMPLE_RATE)) {
    const start = Math.max(0, speech.start / 1000 - PAD_SECONDS);
    // The library reports the end after the closing silence, not where speech stopped.
    const end = Math.min(duration, (speech.end - REDEMPTION_MS) / 1000 + PAD_SECONDS);
    const confirmed = best >= payload.confirmThreshold;
    best = 0;
    if (confirmed && end > start) {
      const within = scores.slice(Math.floor(speech.start / FRAME_MS), Math.ceil((speech.end - REDEMPTION_MS) / FRAME_MS));
      const confidence = within.reduce((a, b) => a + b, 0) / Math.max(1, within.length);
      const region = { start, end, confidence };
      regions.push(region);
      partial(region);
    }
  }
  return regions;
});
