import { z } from 'zod';

// Единый формат ответа API (см. docs/API.md)
export interface PageMeta {
  page: number;
  limit: number;
  total: number;
}

export interface ApiSuccess<T, M = undefined> {
  data: T;
  meta?: M;
}

export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
