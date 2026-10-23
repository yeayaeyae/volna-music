/** Формат времени м:сс (или ч:мм:сс). Некорректные значения → 0:00. */
export function formatTime(totalSec: number | undefined | null): string {
  if (totalSec == null || !Number.isFinite(totalSec) || totalSec < 0) return '0:00';
  const s = Math.floor(totalSec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = String(sec).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

/** Размер в человекочитаемом виде (КБ / МБ / ГБ). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 МБ';
  const MB = 1024 * 1024;
  if (bytes < MB) return `${Math.max(0, Math.round(bytes / 1024))} КБ`;
  if (bytes < 1024 * MB) return `${(bytes / MB).toFixed(bytes < 10 * MB ? 1 : 0)} МБ`;
  return `${(bytes / (1024 * MB)).toFixed(1)} ГБ`;
}

export function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { name?: string; code?: number };
  return err.name === 'QuotaExceededError' || err.code === 22;
}
