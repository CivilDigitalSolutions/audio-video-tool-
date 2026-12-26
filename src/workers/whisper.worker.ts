import {
  LogLevel,
  Tensor,
  env,
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
  type ProgressInfo,
} from '@huggingface/transformers';
import { serve } from '../engines/protocol';
import { MODEL_CACHE, PRECISION, type Backend } from '../lib/models';
import { placeSegments } from '../lib/regions';
import { int16ToFloat } from '../lib/resample';
import type { Region, Segment } from '../lib/types';

export interface WhisperPayload {
  repo: string;
  revision: string;
  backend: Backend;
  base: string;
  chunks: { region: Region; pcm: Int16Array }[];
  /** A Whisper language code, or null to detect it. */
  language: string | null;
}

export interface WhisperPartial {
  segments: Segment[];
}

export interface WhisperResult {
  language: string;
}

interface AsrOutput {
  text: string;
  chunks?: { timestamp: [number, number | null]; text: string }[];
}

const runtime = (base: string, backend: Backend) => {
  const name = `${base}ort-wasm-simd-threaded${backend === 'webgpu' ? '.asyncify' : ''}`;
  return { mjs: `${name}.mjs`, wasm: `${name}.wasm` };
};

/** Transformers.js cannot detect the language yet, so read the model's own first prediction. */
async function detectLanguage(asr: AutomaticSpeechRecognitionPipeline, audio: Float32Array): Promise<string> {
  const { model, processor } = asr;
  const config = model.generation_config as unknown as {
    lang_to_id: Record<string, number>;
    decoder_start_token_id: number;
  };
  const { input_features } = await processor!(audio);
  const { logits } = await model({
    input_features,
    decoder_input_ids: new Tensor('int64', BigInt64Array.of(BigInt(config.decoder_start_token_id)), [1, 1]),
  });
  const scores = logits.data as ArrayLike<number>;
  let best = '<|en|>';
  for (const [token, id] of Object.entries(config.lang_to_id)) {
    if (scores[id]! > scores[config.lang_to_id[best]!]!) best = token;
  }
  return best.slice(2, -2);
}

serve<WhisperPayload, WhisperPartial, WhisperResult>(async (payload, { progress, partial }) => {
  const { repo, revision, backend, base, chunks } = payload;
  env.logLevel = LogLevel.ERROR;
  env.allowLocalModels = false;
  env.cacheKey = MODEL_CACHE;
  // Transformers.js looks up some configuration files on "main" whatever revision it is given.
  // Fixing the revision in the address pins those too, and lets them load offline.
  env.remotePathTemplate = `{model}/resolve/${revision}/`;
  // Engine files are cached by this app. Transformers.js would also need blob: scripts to do it.
  env.useWasmCache = false;
  const { wasm } = env.backends.onnx;
  wasm!.wasmPaths = runtime(base, backend);
  wasm!.numThreads = 1;

  const files = new Map<string, { loaded: number; total: number }>();
  const onDownload = (info: ProgressInfo) => {
    if (info.status !== 'progress') return;
    files.set(info.file, { loaded: info.loaded, total: info.total });
    let loaded = 0;
    let total = 0;
    for (const file of files.values()) {
      loaded += file.loaded;
      total += file.total;
    }
    progress('Loading the transcription model', loaded, total);
  };

  progress('Loading the transcription model', 0, 0);
  const asr = (await pipeline('automatic-speech-recognition', repo, {
    revision,
    device: backend,
    dtype: PRECISION[backend],
    progress_callback: onDownload,
  })) as AutomaticSpeechRecognitionPipeline;

  try {
    let language = payload.language;
    if (!language) {
      progress('Detecting the language', 0, 0);
      // The longest early chunk gives the model the most to go on.
      const sample = chunks.slice(0, 5).reduce((a, b) => (b.pcm.length > a.pcm.length ? b : a));
      language = await detectLanguage(asr, int16ToFloat(sample.pcm));
    }
    for (const [index, { region, pcm }] of chunks.entries()) {
      progress('Transcribing', index, chunks.length);
      const output = await asr(int16ToFloat(pcm), { language, task: 'transcribe', return_timestamps: true });
      const { chunks: found = [], text } = output as AsrOutput;
      const raw =
        found.length > 0
          ? found.map((c) => ({ start: c.timestamp[0], end: c.timestamp[1], text: c.text }))
          : [{ start: 0, end: null, text }];
      partial({ segments: placeSegments(region, raw, String(index)) });
    }
    progress('Transcribing', chunks.length, chunks.length);
    return { language };
  } finally {
    await asr.dispose();
  }
});
