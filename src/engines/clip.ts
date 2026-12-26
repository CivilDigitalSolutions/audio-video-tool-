import type { EncodedPacket, InputTrack, OutputFormat } from 'mediabunny';
import { UserError, throwIfAborted } from '../lib/errors';

export interface Clip {
  blob: Blob;
  extension: string;
  /** Where the clip starts and ends in the original file, in seconds. */
  start: number;
  end: number;
  /** True when the original has sound that could not be copied. */
  soundLost: boolean;
}

const cannot = () =>
  new UserError('clip', 'A clip could not be copied from this file.', 'Note the time and export it from the recorder instead.');

/**
 * Copies part of a file without re-compressing it, so the pictures are exactly the original ones.
 * Most pictures are stored as changes to others, so a clean copy runs from one picture that was stored
 * whole to just before another. It may therefore start a little early and end a little late.
 */
export async function copyClip(file: File, from: number, to: number, signal: AbortSignal): Promise<Clip> {
  const m = await import('mediabunny');
  const input = new m.Input({ source: new m.BlobSource(file), formats: m.ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw cannot();
    const video = await input.getPrimaryVideoTrack();
    const videoCodec = await video?.getCodec();
    if (!video || !videoCodec) throw cannot();
    const audio = await input.getPrimaryAudioTrack();
    const audioCodec = await audio?.getCodec();

    const web = ['vp8', 'vp9', 'av1'].includes(videoCodec);
    const formats: OutputFormat[] = [...(web ? [new m.WebMOutputFormat()] : []), new m.Mp4OutputFormat({ fastStart: 'in-memory' }), new m.MkvOutputFormat()];
    const fits = formats.filter((f) => f.getSupportedVideoCodecs().includes(videoCodec));
    const format = fits.find((f) => !audioCodec || f.getSupportedAudioCodecs().includes(audioCodec)) ?? fits[0];
    if (!format) throw cannot();
    const copySound = !!audio && !!audioCodec && format.getSupportedAudioCodecs().includes(audioCodec);

    const zero = await video.getFirstTimestamp();
    const pictures = new m.EncodedPacketSink(video);
    const first = (await pictures.getKeyPacket(zero + from, { verifyKeyPackets: true })) ?? (await pictures.getFirstKeyPacket({ verifyKeyPackets: true }));
    if (!first) throw cannot();
    const start = first.timestamp;
    let after = await pictures.getKeyPacket(zero + to, { verifyKeyPackets: true });
    while (after && after.timestamp < zero + to) after = await pictures.getNextKeyPacket(after, { verifyKeyPackets: true });
    if (after && after.timestamp <= start) after = null;
    const stop = after?.timestamp ?? Infinity;

    const target = new m.BufferTarget();
    const output = new m.Output({ format, target });
    const videoOut = new m.EncodedVideoPacketSource(videoCodec);
    output.addVideoTrack(videoOut, { rotation: await video.getRotation() });
    const audioOut = copySound ? new m.EncodedAudioPacketSource(audioCodec) : null;
    if (audioOut) output.addAudioTrack(audioOut);
    await output.start();

    let end = start;
    const copy = async (track: InputTrack, packet: EncodedPacket | null, last: EncodedPacket | undefined, write: (packet: EncodedPacket) => Promise<void>) => {
      if (!packet) return;
      for await (const next of new m.EncodedPacketSink(track).packets(packet, last)) {
        throwIfAborted(signal);
        // Sound is in order, so it can stop here. Pictures stop at `last`, and none may be left out before it.
        if (!last && next.timestamp >= stop) break;
        if (next.timestamp < start) continue;
        end = Math.max(end, next.timestamp + next.duration);
        await write(next.clone({ timestamp: next.timestamp - start }));
      }
    };
    const videoConfig = (await video.getDecoderConfig()) ?? undefined;
    const jobs = [copy(video, first, after ?? undefined, (packet) => videoOut.add(packet, { decoderConfig: videoConfig })).then(() => videoOut.close())];
    if (audio && audioOut) {
      const audioConfig = (await audio.getDecoderConfig()) ?? undefined;
      const sound = new m.EncodedPacketSink(audio);
      const firstSound = (await sound.getPacket(start)) ?? (await sound.getFirstPacket());
      jobs.push(copy(audio, firstSound, undefined, (packet) => audioOut.add(packet, { decoderConfig: audioConfig })).then(() => audioOut.close()));
    }
    await Promise.all(jobs);
    await output.finalize();
    if (!target.buffer) throw cannot();
    return {
      blob: new Blob([target.buffer], { type: format.mimeType }),
      extension: format.fileExtension,
      start: start - zero,
      end: end - zero,
      soundLost: !!audio && !copySound,
    };
  } finally {
    input.dispose();
  }
}
