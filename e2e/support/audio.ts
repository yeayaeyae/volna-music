// Генерация маленьких валидных аудиофайлов прямо в тесте: лицензионной проблемы нет, бинарных фикстур в репозитории нет.

function ascii(s: string): Buffer {
  return Buffer.from(s, 'latin1');
}

function u32le(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}

/** Подзаголовок RIFF: id + размер + данные (+ байт выравнивания до чётной длины). */
function riffChunk(id: string, data: Buffer): Buffer {
  const pad = data.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([ascii(id), u32le(data.length), data, pad]);
}

function infoText(id: string, value: string): Buffer {
  // RIFF INFO читается как latin1, поэтому в WAV-тегах только ASCII (кириллица - через mp3 и имя файла)
  return riffChunk(id, Buffer.concat([ascii(value), Buffer.alloc(1)]));
}

export interface WavOptions {
  seconds: number;
  /** Название и исполнитель кладутся в RIFF LIST/INFO (INAM, IART): их читает music-metadata. */
  title?: string;
  artist?: string;
  /** Частота тона (Гц): разные значения дают разные байты, значит разный отпечаток файла. */
  freq?: number;
}

/** WAV: PCM 16 бит, моно, 8 кГц, тихий синус. 3 секунды - около 48 КБ. */
export function makeWav({ seconds, title, artist, freq = 440 }: WavOptions): Buffer {
  const sampleRate = 8000;
  const samples = Math.round(seconds * sampleRate);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 600), i * 2);
  }

  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); // PCM
  fmt.writeUInt16LE(1, 2); // каналов
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * 2, 8); // байт/с
  fmt.writeUInt16LE(2, 12); // выравнивание блока
  fmt.writeUInt16LE(16, 14); // бит на отсчёт

  const info: Buffer[] = [];
  if (title) info.push(infoText('INAM', title));
  if (artist) info.push(infoText('IART', artist));
  const list =
    info.length > 0 ? riffChunk('LIST', Buffer.concat([ascii('INFO'), ...info])) : Buffer.alloc(0);

  const body = Buffer.concat([ascii('WAVE'), riffChunk('fmt ', fmt), list, riffChunk('data', pcm)]);
  return Buffer.concat([ascii('RIFF'), u32le(body.length), body]);
}

function synchsafe(n: number): Buffer {
  return Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
}

function id3Text(id: string, text: string): Buffer {
  // кодировка 1 = UTF-16 с BOM (в ID3v2.3 это единственный способ записать кириллицу)
  const data = Buffer.concat([
    Buffer.from([1, 0xff, 0xfe]),
    Buffer.from(text, 'utf16le'),
    Buffer.alloc(2),
  ]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  return Buffer.concat([ascii(id), size, Buffer.alloc(2), data]);
}

export interface Mp3Options {
  seconds: number;
  title: string;
  artist: string;
}

/**
 * MP3: ID3v2.3-тег + кадры MPEG-1 Layer III 128 кбит/с, 44,1 кГц, целиком из нулей
 * (нулевые side info и main data декодируются в тишину). Около 16 КБ на секунду.
 */
export function makeMp3({ seconds, title, artist }: Mp3Options): Buffer {
  const frames = Math.ceil((seconds * 44100) / 1152);
  const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413)]);
  const tagBody = Buffer.concat([id3Text('TIT2', title), id3Text('TPE1', artist)]);
  const tag = Buffer.concat([
    ascii('ID3'),
    Buffer.from([3, 0, 0]),
    synchsafe(tagBody.length),
    tagBody,
  ]);
  return Buffer.concat([tag, ...Array.from({ length: frames }, () => frame)]);
}
