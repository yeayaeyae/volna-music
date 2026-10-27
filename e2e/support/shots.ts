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

const DIR_W3 = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../docs/qa/screenshots/week3',
);

/** Скриншот экрана недели 3: docs/qa/screenshots/week3/<name>.png */
export async function shotW3(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  mkdirSync(DIR_W3, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({
    path: path.join(DIR_W3, `${name}.png`),
    fullPage: opts.fullPage ?? false,
  });
}
