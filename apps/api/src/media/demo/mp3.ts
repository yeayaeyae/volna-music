import { Mp3Encoder } from '@breezystack/lamejs';

/** Кодирует моно PCM Int16 в MP3 (CBR) чисто-JS энкодером lamejs: ffmpeg не нужен. */
export function encodeMp3(samples: Int16Array, sampleRate: number, kbps = 128): Buffer {
  const encoder = new Mp3Encoder(1, sampleRate, kbps);
  const chunks: Uint8Array[] = [];
  const block = 1152;
  for (let offset = 0; offset < samples.length; offset += block) {
    const part = encoder.encodeBuffer(samples.subarray(offset, offset + block));
    if (part.length > 0) chunks.push(Uint8Array.from(part));
  }
  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(Uint8Array.from(tail));
  return Buffer.concat(chunks);
}

/** Грубая проверка MP3: ID3-тег или синхрослово MPEG-кадра (11 единичных бит) в начале. */
export function looksLikeMp3(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  if (buffer.toString('ascii', 0, 3) === 'ID3') return true;
  return buffer[0] === 0xff && ((buffer[1] ?? 0) & 0xe0) === 0xe0;
}
