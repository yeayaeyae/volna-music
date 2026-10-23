import { accentTextColor, readableTextColor } from './contrast';
import { findGradient } from './presets';
import type { UiSettings } from '@volna/shared';

/** Кэш уже посчитанных CSS-переменных: его читает inline-скрипт в index.html до рендера. */
export const CSS_CACHE_KEY = 'volna:ui-css';

const FONT_SCALE = { s: '0.875', m: '1', l: '1.125' } as const;
const THEME_COLOR = { dark: '#0f0f14', light: '#f5f5f8' } as const;

export type ResolvedTheme = 'dark' | 'light';

export function prefersLight(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: light)').matches
  );
}

export function resolveTheme(
  mode: UiSettings['theme'],
  systemLight = prefersLight(),
): ResolvedTheme {
  if (mode === 'system') return systemLight ? 'light' : 'dark';
  return mode;
}

/**
 * CSS-переменные для настроек. Картинка фона (--bg-image) сюда не входит:
 * она живёт только в IndexedDB и подставляется отдельно.
 * Если тип фона 'image', а картинки на устройстве нет — показываем сплошной фон.
 */
export function computeCssVars(
  settings: UiSettings,
  hasImage: boolean,
  theme: ResolvedTheme = resolveTheme(settings.theme),
): Record<string, string> {
  const bg = settings.background;
  const gradient = bg.type === 'gradient' ? findGradient(bg.gradientId) : undefined;
  const useImage = bg.type === 'image' && hasImage;
  const customBackground = useImage || !!gradient;

  return {
    '--accent': settings.accent,
    '--on-accent': readableTextColor(settings.accent),
    // акцент для текста и иконок на поверхностях: доведён до контраста ≥ 4.5:1 в текущей теме
    '--accent-text': accentTextColor(settings.accent, theme),
    '--font-scale': FONT_SCALE[settings.fontSize],
    '--density': settings.density === 'compact' ? '0.75' : '1',
    '--bg-gradient-dark': gradient ? gradient.dark : 'none',
    '--bg-gradient-light': gradient ? gradient.light : 'none',
    '--bg-blur': useImage && bg.type === 'image' ? `${bg.blur}px` : '0px',
    '--bg-dim': useImage && bg.type === 'image' ? String(bg.dim / 100) : '0',
    // карточки чуть прозрачные поверх своего фона, но достаточно плотные для контраста текста
    '--surface-opacity': customBackground ? '86%' : '100%',
  };
}

export function applySettings(settings: UiSettings, imageUrl: string | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const theme = resolveTheme(settings.theme);
  const vars = computeCssVars(settings, imageUrl !== null, theme);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.style.setProperty(
    '--bg-image',
    imageUrl && settings.background.type === 'image' ? `url("${imageUrl}")` : 'none',
  );

  root.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);

  try {
    localStorage.setItem(CSS_CACHE_KEY, JSON.stringify({ theme: settings.theme, vars }));
  } catch {
    /* localStorage недоступен — применяем без кэша */
  }
}
