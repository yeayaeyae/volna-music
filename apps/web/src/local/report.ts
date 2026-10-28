import type { ImportReport } from './importer';
import { SUPPORTED_FORMATS_LABEL } from './formats';

export const QUOTA_MESSAGE =
  'Недостаточно места в хранилище браузера: освободите место или удалите часть файлов';

/** Заметки о текстах песен (.lrc): сколько привязано и какие файлы остались без трека. */
export function describeLyricsNotes(r: ImportReport): string[] {
  const notes: string[] = [];
  if (r.lyricsAttached > 0) notes.push(`Тексты песен (.lrc) привязаны к трекам: ${r.lyricsAttached}.`);
  if (r.lyricsOrphans.length > 0) {
    const names =
      r.lyricsOrphans.length > 5
        ? `${r.lyricsOrphans.slice(0, 5).join(', ')} и ещё ${r.lyricsOrphans.length - 5}`
        : r.lyricsOrphans.join(', ');
    notes.push(
      `Не удалось привязать текст: ${names}. Имя .lrc должно совпадать с именем аудиофайла (song.mp3 и song.lrc).`,
    );
  }
  return notes;
}

export function skippedCount(r: ImportReport): number {
  return r.duplicates.length + r.unsupported.length + r.unreadable.length + r.noSpace.length;
}

/** Итоговая строка: «Добавлено N, пропущено M (дубликаты: a, неподдерживаемый формат: b, нет места: c)». */
export function formatImportSummary(r: ImportReport): string {
  const skipped = skippedCount(r);
  const head = `Добавлено ${r.added}`;
  if (skipped === 0) return head;
  const parts: string[] = [];
  if (r.duplicates.length) parts.push(`дубликаты: ${r.duplicates.length}`);
  const bad = r.unsupported.length + r.unreadable.length;
  if (bad) parts.push(`неподдерживаемый формат: ${bad}`);
  if (r.noSpace.length) parts.push(`нет места: ${r.noSpace.length}`);
  return `${head}, пропущено ${skipped} (${parts.join(', ')})`;
}

/** Подробности для пользователя: какие файлы и почему не добавлены. */
export function describeImportProblems(r: ImportReport): string[] {
  const lines: string[] = [];
  const list = (names: string[]) =>
    names.length > 5
      ? `${names.slice(0, 5).join(', ')} и ещё ${names.length - 5}`
      : names.join(', ');
  if (r.unsupported.length)
    lines.push(
      `Неподдерживаемый формат: ${list(r.unsupported)}. Поддерживаются: ${SUPPORTED_FORMATS_LABEL}.`,
    );
  if (r.unreadable.length)
    lines.push(`Не удалось прочитать (файл повреждён?): ${list(r.unreadable)}.`);
  if (r.duplicates.length) lines.push(`Уже добавлены: ${list(r.duplicates)}.`);
  if (r.noSpace.length) lines.push(`${QUOTA_MESSAGE}. Не добавлено файлов: ${r.noSpace.length}.`);
  return lines;
}
