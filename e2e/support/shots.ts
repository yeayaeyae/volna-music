import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

const DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../docs/qa/screenshots/week2',
);

/** Скриншот ключевого экрана для отчёта: docs/qa/screenshots/week2/<name>.png */
export async function shot(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  mkdirSync(DIR, { recursive: true });
  // дождёмся, пока отыграют переходы (смена темы, появление списков)
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(DIR, `${name}.png`), fullPage: opts.fullPage ?? false });
}
