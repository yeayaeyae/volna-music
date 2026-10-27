import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'jamendo');

/** Текст записанного ответа Jamendo из tests/fixtures/jamendo. */
export const fixture = (name: string): string => readFileSync(path.join(dir, name), 'utf8');
