import type {
  ImportApplyInput,
  ImportApplyResult,
  ImportItem,
  ImportLinkMeta,
  ImportLinkResult,
  ImportMatchMeta,
  ImportMatchResult,
  ImportParseMeta,
  ImportSourceKind,
} from '@volna/shared';
import { apiRequest } from '../api/client';

export async function parseImport(
  source: ImportSourceKind,
  content: string,
  signal?: AbortSignal,
): Promise<{ items: ImportItem[]; meta: ImportParseMeta | undefined }> {
  const { data, meta } = await apiRequest<{ items: ImportItem[] }, ImportParseMeta>(
    '/import/parse',
    { method: 'POST', json: { source, content }, ...(signal && { signal }) },
  );
  return { items: data.items, meta };
}

export async function linkImport(
  url: string,
  signal?: AbortSignal,
): Promise<{ name: string; items: ImportItem[]; meta: ImportLinkMeta | undefined }> {
  const { data, meta } = await apiRequest<ImportLinkResult, ImportLinkMeta>('/import/link', {
    method: 'POST',
    json: { url },
    ...(signal && { signal }),
  });
  return { name: data.name, items: data.items, meta };
}

export async function matchImport(
  items: ImportItem[],
  lookupExternal: boolean,
  signal?: AbortSignal,
): Promise<{ results: ImportMatchResult[]; meta: ImportMatchMeta | undefined }> {
  const { data, meta } = await apiRequest<ImportMatchResult[], ImportMatchMeta>('/import/match', {
    method: 'POST',
    json: { items, lookupExternal },
    ...(signal && { signal }),
  });
  return { results: data, meta };
}

export async function applyImport(input: ImportApplyInput): Promise<ImportApplyResult> {
  const { data } = await apiRequest<ImportApplyResult>('/import/apply', {
    method: 'POST',
    json: input,
  });
  return data;
}
