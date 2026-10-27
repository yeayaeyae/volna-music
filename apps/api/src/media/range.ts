import type { ByteRange } from './storage-types.js';

export type RangeResult =
  { kind: 'none' } | { kind: 'ok'; range: ByteRange } | { kind: 'unsatisfiable' };

/**
 * Разбор заголовка Range для объекта размером `size` (RFC 9110, раздел 14).
 *  - нет заголовка, единица не `bytes`, несколько диапазонов -> none (отдаём объект целиком);
 *  - `bytes=a-b`, `bytes=a-`, `bytes=-n` -> ok (конец обрезается по размеру);
 *  - диапазон вне объекта, start > end, `bytes=-0`, мусор -> unsatisfiable (416).
 */
export function parseRange(header: string | undefined, size: number): RangeResult {
  if (header === undefined) return { kind: 'none' };
  const match = /^\s*bytes\s*=\s*(.*)$/i.exec(header);
  if (!match) return { kind: 'none' };
  const spec = (match[1] ?? '').trim();
  if (spec.includes(',')) return { kind: 'none' };

  const parts = /^(\d*)-(\d*)$/.exec(spec);
  if (!parts) return { kind: 'unsatisfiable' };
  const [, first = '', last = ''] = parts;
  if (first === '' && last === '') return { kind: 'unsatisfiable' };

  // строки только из цифр: Number() даёт конечное число, для 309+ цифр - Infinity; точность
  // выше 2^53 не нужна, потому что всё, что больше размера файла, обрезается до size - 1
  const toNumber = (value: string) => Number(value);
  if (size <= 0) return { kind: 'unsatisfiable' };

  if (first === '') {
    // суффикс: последние n байт (n больше размера - весь файл)
    const n = toNumber(last);
    if (n <= 0) return { kind: 'unsatisfiable' };
    return { kind: 'ok', range: { start: Math.max(0, size - n), end: size - 1 } };
  }

  const start = toNumber(first);
  if (start >= size) return { kind: 'unsatisfiable' };
  if (last === '') return { kind: 'ok', range: { start, end: size - 1 } };

  const end = toNumber(last);
  if (end < start) return { kind: 'unsatisfiable' };
  return { kind: 'ok', range: { start, end: Math.min(end, size - 1) } };
}
