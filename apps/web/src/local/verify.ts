import { resolveExtension, type FileLike } from './formats';

/**
 * Проверка, что файл с «аудио»-расширением действительно аудио (US-29.2): расширение и MIME
 * легко подделать, а music-metadata на мусоре не всегда бросает ошибку.
 *  1. сигнатура контейнера (RIFF/WAVE, ID3 или кадр MPEG, OggS, fLaC, ftyp, ADTS);
 *  2. music-metadata вернул ненулевую длительность;
 *  3. при сомнении (длительности нет) — пробное декодирование начала файла.
 */

/** Сколько байт читаем для сигнатуры. */
export const HEAD_BYTES = 64 * 1024;
/** Сколько байт отдаём на пробное декодирование. */
export const TRIAL_DECODE_BYTES = 512 * 1024;
const AUDIO_ELEMENT_TIMEOUT_MS = 5000;

const ascii = (b: Uint8Array, from: number, text: string): boolean =>
  b.length >= from + text.length && [...text].every((ch, i) => b[from + i] === ch.charCodeAt(0));

/** Размер тега ID3v2 в начале файла (0, если тега нет). Нужен, чтобы заглянуть за него. */
function id3Length(b: Uint8Array): number {
  if (!ascii(b, 0, 'ID3') || b.length < 10) return 0;
  const size =
    ((b[6] ?? 0) & 0x7f) * 0x200000 +
    ((b[7] ?? 0) & 0x7f) * 0x4000 +
    ((b[8] ?? 0) & 0x7f) * 0x80 +
    ((b[9] ?? 0) & 0x7f);
  return 10 + size;
}

/** Заголовок кадра MPEG Audio (11 бит синхронизации + допустимые версия/слой/битрейт/частота). */
function isMpegFrameHeader(b: Uint8Array, i: number): boolean {
  const b1 = b[i + 1];
  const b2 = b[i + 2];
  if (b[i] !== 0xff || b1 === undefined || b2 === undefined || (b1 & 0xe0) !== 0xe0) return false;
  const version = (b1 >> 3) & 3;
  const layer = (b1 >> 1) & 3;
  const bitrate = b2 >> 4;
  const sampleRate = (b2 >> 2) & 3;
  return version !== 1 && layer !== 0 && bitrate !== 0xf && sampleRate !== 3;
}

function hasMpegFrame(b: Uint8Array, from = 0): boolean {
  for (let i = from; i + 3 < b.length; i++) {
    if (isMpegFrameHeader(b, i)) return true;
  }
  return false;
}

/** ADTS (сырой AAC): 12 бит синхронизации, слой 00. */
function isAdtsHeader(b: Uint8Array, i: number): boolean {
  const b1 = b[i + 1];
  return b[i] === 0xff && b1 !== undefined && (b1 & 0xf6) === 0xf0;
}

const MP4_ATOMS = ['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide'];

/** Контейнер аудио, определённый по содержимому. */
export type AudioContainer = 'wav' | 'mp3' | 'ogg' | 'flac' | 'm4a' | 'aac';

/**
 * Определяет контейнер по началу файла, не глядя на расширение (F-07: настоящий MP3 под `.wav` — не мусор).
 * Для mp3 допускается мусор перед первым кадром (в пределах окна HEAD_BYTES); тег ID3 в начале пропускается.
 * null — это не похоже ни на один поддерживаемый формат.
 */
export function detectContainer(head: Uint8Array): AudioContainer | null {
  const skip = id3Length(head);
  if (skip > 0) {
    // тег больше окна: заглянуть за него нельзя — это ID3 в начале mp3/flac/aac, считаем mp3
    if (skip >= head.length) return 'mp3';
    if (ascii(head, skip, 'fLaC')) return 'flac';
    if (isAdtsHeader(head, skip)) return 'aac';
    return hasMpegFrame(head, skip) ? 'mp3' : null;
  }
  if (ascii(head, 0, 'RIFF') && ascii(head, 8, 'WAVE')) return 'wav';
  if (ascii(head, 0, 'OggS')) return 'ogg';
  if (ascii(head, 0, 'fLaC')) return 'flac';
  if (MP4_ATOMS.some((atom) => ascii(head, 4, atom))) return 'm4a';
  if (ascii(head, 0, 'ADIF') || isAdtsHeader(head, 0)) return 'aac';
  return hasMpegFrame(head) ? 'mp3' : null;
}

const CONTAINER_OF_EXT: Record<string, AudioContainer> = {
  wav: 'wav',
  mp3: 'mp3',
  ogg: 'ogg',
  opus: 'ogg',
  flac: 'flac',
  m4a: 'm4a',
  aac: 'aac',
};

/** Совпадает ли начало файла с контейнером, заявленным расширением. */
export function hasValidSignature(head: Uint8Array, ext: string): boolean {
  const detected = detectContainer(head);
  return detected !== null && CONTAINER_OF_EXT[ext] === detected;
}

/** Расширение для хранения: заявленное, если оно соответствует содержимому, иначе по содержимому. */
export function extensionFor(declared: string, container: AudioContainer): string {
  return CONTAINER_OF_EXT[declared] === container ? declared : container;
}

/** Читает начало файла и определяет контейнер (null — не аудио). */
export async function sniffContainer(file: Blob): Promise<AudioContainer | null> {
  return detectContainer(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()));
}

type OfflineCtx = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

function offlineAudioContext(): OfflineCtx | null {
  const g = globalThis as unknown as {
    OfflineAudioContext?: OfflineCtx;
    webkitOfflineAudioContext?: OfflineCtx;
  };
  return g.OfflineAudioContext ?? g.webkitOfflineAudioContext ?? null;
}

/**
 * Пробное декодирование. true — декодировалось, false — нет, null — браузер не умеет проверять.
 * Файл больше TRIAL_DECODE_BYTES декодируется по началу (обрезанный поток для mp3/ogg/flac допустим).
 */
export async function trialDecode(
  file: Blob,
): Promise<{ ok: boolean; durationSec?: number } | null> {
  const Ctx = offlineAudioContext();
  if (Ctx) {
    try {
      const whole = file.size <= TRIAL_DECODE_BYTES;
      const bytes = await file.slice(0, TRIAL_DECODE_BYTES).arrayBuffer();
      const buffer = await new Ctx(1, 1, 44100).decodeAudioData(bytes);
      const ok = buffer.length > 0 && buffer.duration > 0;
      return ok && whole ? { ok, durationSec: buffer.duration } : { ok };
    } catch {
      return { ok: false };
    }
  }
  return audioElementCheck(file);
}

/** Запасной способ: <audio> должен дойти до loadedmetadata за разумное время. */
function audioElementCheck(file: Blob): Promise<{ ok: boolean; durationSec?: number } | null> {
  if (typeof Audio === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const audio = new Audio();
    const url = URL.createObjectURL(file);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      const duration = audio.duration;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      resolve(
        ok && Number.isFinite(duration) && duration > 0 ? { ok, durationSec: duration } : { ok },
      );
    };
    const timer = setTimeout(() => done(false), AUDIO_ELEMENT_TIMEOUT_MS);
    audio.preload = 'metadata';
    audio.addEventListener('loadedmetadata', () => done(true), { once: true });
    audio.addEventListener('error', () => done(false), { once: true });
    audio.src = url;
  });
}

export type VerifyResult =
  { ok: true; durationSec?: number; container: AudioContainer } | { ok: false };

/**
 * durationSec — то, что вернул music-metadata (может отсутствовать). container — результат
 * sniffContainer, если он уже известен. Возвращает ok:false, если файл не похож на воспроизводимое аудио.
 */
export async function verifyAudio(
  file: Blob & FileLike,
  durationSec: number | undefined,
  knownContainer?: AudioContainer | null,
): Promise<VerifyResult> {
  if (!resolveExtension(file)) return { ok: false };

  // контейнер определяется по содержимому, а не по расширению: подписи не доверяем, но и не наказываем за неё
  const container = knownContainer === undefined ? await sniffContainer(file) : knownContainer;
  if (!container) return { ok: false };

  if (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0) {
    return { ok: true, durationSec, container };
  }

  // сигнатура есть, а длительности нет: убеждаемся, что файл вообще декодируется
  const trial = await trialDecode(file);
  if (trial === null) return { ok: true, container }; // проверить нечем — не отвергаем по подозрению
  if (!trial.ok) return { ok: false };
  return trial.durationSec !== undefined
    ? { ok: true, durationSec: trial.durationSec, container }
    : { ok: true, container };
}
