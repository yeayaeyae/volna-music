/** Минимальный кодировщик и разборщик заголовка WAV (PCM 16 бит). */

export interface WavInfo {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataBytes: number;
  durationSec: number;
}

/** Кодирует PCM Int16 (чередование каналов для stereo) в WAV. */
export function encodeWav(samples: Int16Array, sampleRate: number, channels = 1): Buffer {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // размер блока fmt
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * 2, 28); // байт в секунду
  buffer.writeUInt16LE(channels * 2, 32); // выравнивание блока
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) buffer.writeInt16LE(samples[i] ?? 0, 44 + i * 2);
  return buffer;
}

/** Разбирает заголовок WAV; бросает Error, если это не PCM WAV. */
export function readWavInfo(buffer: Buffer): WavInfo {
  if (
    buffer.length < 44 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WAVE' ||
    buffer.toString('ascii', 12, 16) !== 'fmt '
  ) {
    throw new Error('Не WAV: нет заголовка RIFF/WAVE/fmt');
  }
  const format = buffer.readUInt16LE(20);
  if (format !== 1) throw new Error('Поддерживается только PCM');
  const channels = buffer.readUInt16LE(22);
  const sampleRate = buffer.readUInt32LE(24);
  const bitsPerSample = buffer.readUInt16LE(34);
  if (buffer.toString('ascii', 36, 40) !== 'data') throw new Error('Нет блока data');
  const dataBytes = buffer.readUInt32LE(40);
  const durationSec = dataBytes / (sampleRate * channels * (bitsPerSample / 8));
  return { sampleRate, channels, bitsPerSample, dataBytes, durationSec };
}
