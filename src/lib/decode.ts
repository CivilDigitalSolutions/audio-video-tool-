import { UserError, isAbort, throwIfAborted } from './errors';
import { StreamResampler, floatToInt16, mixDown } from './resample';
import { SAMPLE_RATE } from './types';

export interface MediaInfo {
  kind: 'audio' | 'video';
  /** Null when the file does not say. */
  duration: number | null;
  playable: boolean;
}

/** decodeAudioData needs the whole file in memory. Above this size, read it in pieces instead. */
const WHOLE_FILE_LIMIT = 200 * 1024 * 1024;

const VIDEO_EXTENSION = /\.(mp4|m4v|mov|mkv|avi|mpe?g|3gp|wmv|ogv)$/i;

/** Reads the duration and type without decoding anything. */
export function probeMedia(file: Blob & { name?: string }, url: string): Promise<MediaInfo> {
  return new Promise((resolve) => {
    const guess = file.type.startsWith('video/') || VIDEO_EXTENSION.test(file.name ?? '');
    const element = document.createElement('video');
    const finish = (playable: boolean) => {
      clearTimeout(timer);
      const info: MediaInfo = {
        kind: (playable ? element.videoWidth > 0 : guess) ? 'video' : 'audio',
        duration: Number.isFinite(element.duration) && element.duration > 0 ? element.duration : null,
        playable,
      };
      element.removeAttribute('src');
      element.load();
      resolve(info);
    };
    const timer = setTimeout(() => finish(false), 10_000);
    element.onloadedmetadata = () => finish(true);
    element.onerror = () => finish(false);
    element.preload = 'metadata';
    element.src = url;
  });
}

const noAudio = () =>
  new UserError(
    'no-audio',
    'This file has no audio track.',
    'There is no speech to find. If it is a video, you can still check it for faces, objects and on-screen text.',
  );

export interface DecodeOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** Decodes any supported file to 16 kHz mono. */
export async function decodeAudio(file: Blob, options: DecodeOptions = {}): Promise<Int16Array> {
  if (file.size === 0) {
    throw new UserError('empty', 'This file is empty.', 'Choose a different file.');
  }
  if (file.size <= WHOLE_FILE_LIMIT) {
    try {
      // An offline context at 16 kHz makes the browser resample while it decodes.
      const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
      const buffer = await context.decodeAudioData(await file.arrayBuffer());
      throwIfAborted(options.signal);
      if (buffer.length > 0) {
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
        return floatToInt16(mixDown(channels));
      }
    } catch (error) {
      if (isAbort(error)) throw error;
      // Not a format decodeAudioData accepts, or there is no audio. The demuxer can tell which.
    }
  }
  return decodeWithDemuxer(file, options);
}

async function decodeWithDemuxer(file: Blob, { signal, onProgress }: DecodeOptions): Promise<Int16Array> {
  const { ALL_FORMATS, AudioSampleSink, BlobSource, Input } = await import('mediabunny');
  throwIfAborted(signal);
  using input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const convert = 'Convert it to MP4 or WAV with another app, then open it again.';

  if (!(await input.canRead())) {
    throw new UserError('format', 'This file type is not supported, or the file is damaged.', convert);
  }
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw noAudio();
  if (!(await track.canDecode())) {
    const codec = await track.getCodec();
    throw new UserError(
      'codec',
      `Your browser cannot decode the audio in this file${codec ? ` (${codec.toUpperCase()})` : ''}.`,
      convert,
    );
  }

  const duration = await track.computeDuration();
  let resampler: StreamResampler | null = null;
  try {
    for await (const sample of new AudioSampleSink(track).samples()) {
      try {
        throwIfAborted(signal);
        resampler ??= new StreamResampler(sample.sampleRate);
        const channels = Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
          const data = new Float32Array(sample.numberOfFrames);
          sample.copyTo(data, { planeIndex, format: 'f32-planar' });
          return data;
        });
        resampler.push(mixDown(channels));
        onProgress?.(duration > 0 ? Math.min(1, sample.timestamp / duration) : 0);
      } finally {
        sample.close();
      }
    }
  } catch (error) {
    if (isAbort(error)) throw error;
    console.error(error);
    throw new UserError('decode', 'The audio in this file could not be read. It may be damaged.', convert);
  }
  if (!resampler) throw noAudio();
  return resampler.finish();
}

/**
 * Browser recordings have no duration or seek index, so players cannot jump around in them.
 * Rewriting the container fixes that without re-encoding the sound.
 */
export async function makeSeekable(recording: Blob): Promise<Blob> {
  try {
    const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, WebMOutputFormat } =
      await import('mediabunny');
    const mp4 = recording.type.includes('mp4');
    const target = new BufferTarget();
    using input = new Input({ source: new BlobSource(recording), formats: ALL_FORMATS });
    const output = new Output({ format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target });
    const conversion = await Conversion.init({ input, output });
    if (!conversion.isValid) return recording;
    await conversion.execute();
    return target.buffer ? new Blob([target.buffer], { type: mp4 ? 'audio/mp4' : 'audio/webm' }) : recording;
  } catch (error) {
    console.warn('Could not index the recording', error);
    return recording;
  }
}
