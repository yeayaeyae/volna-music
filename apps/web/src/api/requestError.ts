import type { ValidationErrorDetail } from '@volna/shared';

export class ApiRequestError extends Error {
  /** Ошибки по полям формы: из error.details при VALIDATION_ERROR. */
  public readonly details: ValidationErrorDetail[];
  /** Секунды из заголовка Retry-After (для 429). */
  public readonly retryAfter: number | null;

  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    opts: { details?: unknown; retryAfter?: number | null } = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.details = parseDetails(opts.details);
    this.retryAfter = opts.retryAfter ?? null;
  }
}

function parseDetails(raw: unknown): ValidationErrorDetail[] {
  if (!Array.isArray(raw)) return [];
  const out: ValidationErrorDetail[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const { field, message } = item as { field?: unknown; message?: unknown };
    if (typeof field === 'string' && typeof message === 'string') out.push({ field, message });
  }
  return out;
}

export function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : null;
}
