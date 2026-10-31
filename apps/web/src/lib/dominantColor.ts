import { useEffect, useState } from 'react';

/**
 * Доминирующий цвет обложки для градиента шапки страницы. Без зависимостей: картинка рисуется
 * на маленьком canvas, пиксели раскладываются по корзинам 4×4×4 бита, побеждает самая «насыщенная»
 * (вес = насыщенность × яркость), чтобы серый и почти чёрный фон не выигрывали.
 * Результаты кэшируются по URL. Если цвет получить нельзя (SVG демо-каталога, CORS, ошибка загрузки),
 * возвращается null и шапка использует акцентный цвет.
 */

const SAMPLE = 32;
const cache = new Map<string, Promise<string | null>>();

/** Чистая часть: выбор цвета по RGBA-данным. Экспортирована для тестов. */
export function pickDominant(data: ArrayLike<number>): string | null {
  const weight = new Float64Array(4096);
  const sum = new Float64Array(4096 * 3);
  const count = new Float64Array(4096);
  let any = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const a = data[i + 3]! / 255;
    if (a < 0.5) continue;
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const light = (max + min) / 510;
    if (light < 0.1 || light > 0.92) continue;
    const sat = max === min ? 0 : (max - min) / (255 - Math.abs(max + min - 255));
    const w = sat * (1 - Math.abs(2 * light - 1)) + 0.02;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    weight[key]! += w;
    count[key]! += 1;
    sum[key * 3]! += r;
    sum[key * 3 + 1]! += g;
    sum[key * 3 + 2]! += b;
    any += 1;
  }
  if (any === 0) return null;
  let best = -1;
  let bestW = 0;
  for (let k = 0; k < 4096; k++) {
    if (weight[k]! > bestW) {
      bestW = weight[k]!;
      best = k;
    }
  }
  if (best < 0 || count[best]! === 0) return null;
  const n = count[best]!;
  const r = Math.round(sum[best * 3]! / n);
  const g = Math.round(sum[best * 3 + 1]! / n);
  const b = Math.round(sum[best * 3 + 2]! / n);
  return `rgb(${r} ${g} ${b})`;
}

function isVector(url: string): boolean {
  return /^data:image\/svg/i.test(url) || /\.svg(\?|#|$)/i.test(url);
}

/**
 * Только свои картинки (`/media/...`, тот же origin): без CORS-режима запрос совпадает с запросом
 * тега `<img>` и берётся из кэша, поэтому обложка не грузится дважды. Чужие источники без CORS всё
 * равно «портят» canvas - для них цвет не считаем и ничего не запрашиваем.
 */
export function isSameOrigin(url: string): boolean {
  if (url.startsWith('//')) return false;
  if (url.startsWith('/')) return true;
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

function compute(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    if (
      typeof document === 'undefined' ||
      typeof Image === 'undefined' ||
      isVector(url) ||
      !isSameOrigin(url)
    ) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE;
        canvas.height = SAMPLE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
        resolve(pickDominant(ctx.getImageData(0, 0, SAMPLE, SAMPLE).data));
      } catch {
        resolve(null); // canvas «испорчен» чужим источником без CORS
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function getDominantColor(url: string): Promise<string | null> {
  let p = cache.get(url);
  if (!p) {
    p = compute(url);
    cache.set(url, p);
  }
  return p;
}

/** Цвет обложки для CSS-переменной `--hero`; null, пока считается или если получить нельзя. */
export function useCoverColor(url: string | null | undefined): string | null {
  const [state, setState] = useState<{ url: string; color: string | null } | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    void getDominantColor(url).then((color) => {
      if (alive) setState({ url, color });
    });
    return () => {
      alive = false;
    };
  }, [url]);
  return url && state?.url === url ? state.color : null;
}
