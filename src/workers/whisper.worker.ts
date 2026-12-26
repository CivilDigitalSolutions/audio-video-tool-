import {
  LogLevel,
  LogitsProcessor,
  Tensor,
  env,
  pipeline,
  type AutomaticSpeechRecognitionPipeline,
  type ProgressInfo,
} from '@huggingface/transformers';
import { serve } from '../engines/protocol';
import { scoreLines, type ScoredText } from '../lib/confidence';
import { MODEL_CACHE, PRECISION, type Backend } from '../lib/models';
import { placeSegments } from '../lib/regions';
import { int16ToFloat } from '../lib/resample';
import type { Region, Segment } from '../lib/types';

export interface WhisperPayload {
  repo: string;
  /** Folder on this site that holds the model. */
  models: string;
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

/**
 * Notes how likely the model thought each token was. Transformers.js does not report this, so one
 * hook sees the scores before each choice and the other sees which token was chosen.
 */
class TokenScores extends LogitsProcessor {
  readonly tokens: { id: number; logProb: number }[] = [];
  private scores: ArrayLike<number> | null = null;
  private logTotal = 0;

  _call(_ids: bigint[][], logits: Tensor) {
    const scores = logits.data as Float32Array;
    let max = -Infinity;
    for (const score of scores) if (score > max) max = score;
    let total = 0;
    for (const score of scores) total += Math.exp(score - max);
    this.logTotal = max + Math.log(total);
    this.scores = scores;
    return logits;
  }

  readonly streamer = {
    put: (ids: bigint[][]) => {
      // The first call of each pass holds the prompt, which was not a choice.
      if (!this.scores) return;
      const id = Number(ids[0]!.at(-1));
      this.tokens.push({ id, logProb: this.scores[id]! - this.logTotal });
      this.scores = null;
    },
    end: () => {},
  };
}

/** Groups tokens into the text between timestamps. Every ID from `firstSpecial` up is not text. */
function betweenTimestamps(tokens: TokenScores['tokens'], firstSpecial: number, decode: (ids: number[]) => string): ScoredText[] {
  const groups: TokenScores['tokens'][] = [[]];
  for (const token of tokens) {
    if (token.id >= firstSpecial) groups.push([]);
    else groups.at(-1)!.push(token);
  }
  return groups
    .filter((group) => group.length > 0)
    .map((group) => ({ text: decode(group.map((t) => t.id)), logProbs: group.map((t) => t.logProb) }));
}

serve<WhisperPayload, WhisperPartial, WhisperResult>(async (payload, { progress, partial }) => {
  const { repo, models, backend, base, chunks } = payload;
  env.logLevel = LogLevel.ERROR;
  env.allowLocalModels = false;
  env.cacheKey = MODEL_CACHE;
  // Load the model from this site. The default is Hugging Face, which the security policy blocks.
  const { origin, pathname } = new URL(models);
  env.remoteHost = `${origin}/`;
  env.remotePathTemplate = pathname.slice(1);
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
      const scores = new TokenScores();
      const output = await asr(int16ToFloat(pcm), {
        language,
        task: 'transcribe',
        return_timestamps: true,
        logits_processor: [scores],
        streamer: scores.streamer,
      } as object);
      const { chunks: found = [], text } = output as AsrOutput;
      const raw =
        found.length > 0
          ? found.map((c) => ({ start: c.timestamp[0], end: c.timestamp[1], text: c.text }))
          : [{ start: 0, end: null, text }];
      const eos = asr.model.generation_config!.eos_token_id as number | number[];
      const written = betweenTimestamps(scores.tokens, [eos].flat()[0]!, (ids) => asr.tokenizer.decode(ids));
      const confidence = scoreLines(raw.map((line) => line.text), written);
      const scored = raw.map((line, i) => ({ ...line, confidence: confidence[i] }));
      partial({ segments: placeSegments(region, scored, String(index)) });
    }
    progress('Transcribing', chunks.length, chunks.length);
    return { language };
  } finally {
    await asr.dispose();
  }
});
