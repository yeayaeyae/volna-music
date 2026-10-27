/** Поддерживаемые форматы локальных файлов. */
export const SUPPORTED_EXTENSIONS = ['mp3', 'flac', 'ogg', 'opus', 'wav', 'm4a', 'aac'] as const;
export const SUPPORTED_FORMATS_LABEL = 'mp3, flac, ogg, opus, wav, m4a, aac';

const EXT_TO_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg; codecs=opus',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
};

/** MIME → расширение, на случай файлов без расширения в имени. */
const MIME_TO_EXT: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/x-aac': 'aac',
};

/** Форматы, которые похожи на аудио, но мы их не поддерживаем (для сообщений об ошибках). */
const OTHER_AUDIO_EXTENSIONS = [
  'wma',
  'aiff',
  'aif',
  'ape',
  'wv',
  'mka',
  'oga',
  'amr',
  'mid',
  'midi',
];

export interface FileLike {
  name: string;
  type: string;
}

export function getExtension(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 && i < name.length - 1 ? name.slice(i + 1).toLowerCase() : '';
}

/** Расширение, под которым храним файл (из имени либо из MIME). */
export function resolveExtension(file: FileLike): string | null {
  const ext = getExtension(file.name);
  if ((SUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) return ext;
  const fromMime = MIME_TO_EXT[file.type.toLowerCase()];
  return ext === '' && fromMime ? fromMime : null;
}

export function mimeForExtension(ext: string): string {
  return EXT_TO_MIME[ext] ?? 'application/octet-stream';
}

export function mimeForFile(file: FileLike): string {
  const ext = resolveExtension(file);
  return ext ? (EXT_TO_MIME[ext] as string) : file.type;
}

/** Может ли этот браузер воспроизвести данный MIME (по canPlayType). */
export function browserCanPlay(mime: string): boolean {
  try {
    return new Audio().canPlayType(mime) !== '';
  } catch {
    return false;
  }
}

/**
 * ok — формат поддерживается и браузер умеет его играть;
 * unsupported — формат не из списка либо браузер не может его воспроизвести.
 */
export function checkAudioFile(
  file: FileLike,
  canPlay: (mime: string) => boolean = browserCanPlay,
): 'ok' | 'unsupported' {
  const ext = resolveExtension(file);
  if (!ext) return 'unsupported';
  return canPlay(EXT_TO_MIME[ext] as string) ? 'ok' : 'unsupported';
}

/**
 * Похож ли файл на аудио. Нужен при сканировании папок, чтобы молча пропускать
 * обложки, .cue, .txt и прочее — а в итог попадали только настоящие аудиофайлы.
 */
export function looksLikeAudio(file: FileLike): boolean {
  if (file.type.toLowerCase().startsWith('audio/')) return true;
  const ext = getExtension(file.name);
  return (
    (SUPPORTED_EXTENSIONS as readonly string[]).includes(ext) ||
    OTHER_AUDIO_EXTENSIONS.includes(ext)
  );
}
