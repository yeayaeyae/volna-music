import type { Page } from '@playwright/test';

/**
 * Приложение держит единственный `new Audio()` вне DOM. Перехватываем play(), чтобы тест мог читать
 * состояние реального медиа-элемента (paused, currentTime). Вызывать до page.goto().
 */
export async function installAudioSpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      (window as unknown as { __audio?: HTMLMediaElement }).__audio = this;
      return original.call(this);
    };
  });
}

export interface AudioState {
  paused: boolean;
  currentTime: number;
  duration: number;
  ended: boolean;
  hasSrc: boolean;
  error: string | null;
}

export async function audioState(page: Page): Promise<AudioState | null> {
  return page.evaluate(() => {
    const el = (window as unknown as { __audio?: HTMLMediaElement }).__audio;
    if (!el) return null;
    return {
      paused: el.paused,
      currentTime: el.currentTime,
      duration: el.duration,
      ended: el.ended,
      hasSrc: !!el.getAttribute('src'),
      error: el.error ? `${el.error.code}: ${el.error.message}` : null,
    };
  });
}

/** Раскрывает остров (мини-плеер): прогресс, громкость, «Нравится», «Текст» и «Во весь экран» лежат в его карточке. */
export async function expandMini(page: Page): Promise<void> {
  const capsule = page.getByRole('button', { name: /Развернуть плеер/ });
  if ((await capsule.getAttribute('aria-expanded')) !== 'true') await capsule.click();
  await page.getByRole('button', { name: 'Свернуть мини-плеер' }).waitFor();
}

/** Остров -> раскрыть -> «Во весь экран». */
export async function openFullPlayer(page: Page): Promise<void> {
  await expandMini(page);
  await page.getByRole('button', { name: 'Во весь экран' }).click();
}
