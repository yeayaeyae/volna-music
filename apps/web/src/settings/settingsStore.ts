import { create } from 'zustand';
import { isQuotaError } from '../lib/format';
import { shrinkImage } from '../lib/image';
import { applySettings } from './apply';
import {
  BG_IMAGE_MAX_SIDE,
  deleteBackgroundImage,
  loadBackgroundImage,
  saveBackgroundImage,
  validateBackgroundFile,
} from './backgroundImage';
import type { UiSettings } from '@volna/shared';
import {
  DEFAULT_IMAGE_PARAMS,
  cloneDefaultSettings,
  isValidHexColor,
  parseStoredSettings,
} from './sanitize';
import type { Background } from './types';

export const SETTINGS_STORAGE_KEY = 'volna:ui-settings';

type SimpleKeys = 'theme' | 'fontSize' | 'density';

export interface SettingsState {
  settings: UiSettings;
  /** object URL картинки фона (только на этом устройстве). */
  imageUrl: string | null;
  /** Закончили ли мы искать картинку в IndexedDB (нужно для подсказки «выберите изображение»). */
  imageChecked: boolean;
  /** Последние blur/dim — чтобы не терять их при переключении типа фона. Не сохраняется. */
  imageParams: { blur: number; dim: number };

  setSimple: <K extends SimpleKeys>(key: K, value: UiSettings[K]) => void;
  /** Принимает только валидный #rrggbb; возвращает false, если значение отклонено. */
  setAccent: (hex: string) => boolean;
  setBackground: (bg: Background) => void;
  setBackgroundType: (type: Background['type'], gradientId?: string) => void;
  setImageParams: (patch: { blur?: number; dim?: number }) => void;
  /** Принимает картинку, сжимает и сохраняет в IndexedDB. Возвращает текст ошибки или null. */
  setBackgroundImage: (file: File) => Promise<string | null>;
  reset: () => Promise<void>;
  /** Заменяет настройки целиком (например, пришедшие с сервера после входа). */
  replaceSettings: (settings: UiSettings) => void;
}

/** Есть ли в этом браузере сохранённые настройки оформления (гость что-то менял). */
export function hasStoredSettings(): boolean {
  try {
    return localStorage.getItem(SETTINGS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function readStored(): UiSettings {
  try {
    return parseStoredSettings(localStorage.getItem(SETTINGS_STORAGE_KEY));
  } catch {
    return parseStoredSettings(null);
  }
}

function initialImageParams(s: UiSettings) {
  return s.background.type === 'image'
    ? { blur: s.background.blur, dim: s.background.dim }
    : { ...DEFAULT_IMAGE_PARAMS };
}

const initial = readStored();

export const useSettingsStore = create<SettingsState>((set, get) => ({
  settings: initial,
  imageUrl: null,
  imageChecked: false,
  imageParams: initialImageParams(initial),

  setSimple: (key, value) => set({ settings: { ...get().settings, [key]: value } }),

  setAccent: (hex) => {
    if (!isValidHexColor(hex)) return false;
    set({ settings: { ...get().settings, accent: hex.toLowerCase() } });
    return true;
  },

  setBackground: (background) => set({ settings: { ...get().settings, background } }),

  setBackgroundType: (type, gradientId = 'aurora') => {
    const { settings, imageParams } = get();
    if (type === 'solid') set({ settings: { ...settings, background: { type: 'solid' } } });
    else if (type === 'gradient')
      set({ settings: { ...settings, background: { type: 'gradient', gradientId } } });
    else set({ settings: { ...settings, background: { type: 'image', ...imageParams } } });
  },

  setImageParams: (patch) => {
    const { settings, imageParams } = get();
    const next = { ...imageParams, ...patch };
    set({
      imageParams: next,
      settings:
        settings.background.type === 'image'
          ? { ...settings, background: { type: 'image', ...next } }
          : settings,
    });
  },

  setBackgroundImage: async (file) => {
    const problem = validateBackgroundFile(file);
    if (problem) return problem;

    let blob: Blob;
    try {
      blob = await shrinkImage(file, BG_IMAGE_MAX_SIDE, 0.85);
    } catch {
      return 'Не удалось прочитать изображение. Выберите другой файл.';
    }
    try {
      await saveBackgroundImage(blob);
    } catch (e) {
      return isQuotaError(e)
        ? 'Недостаточно места в хранилище браузера: освободите место или удалите часть файлов.'
        : 'Не удалось сохранить изображение в браузере.';
    }

    const previous = get().imageUrl;
    const imageUrl = URL.createObjectURL(blob);
    const { settings, imageParams } = get();
    set({
      imageUrl,
      imageChecked: true,
      settings: { ...settings, background: { type: 'image', ...imageParams } },
    });
    if (previous) URL.revokeObjectURL(previous);
    return null;
  },

  reset: async () => {
    const previous = get().imageUrl;
    await deleteBackgroundImage();
    set({
      settings: cloneDefaultSettings(),
      imageUrl: null,
      imageParams: { ...DEFAULT_IMAGE_PARAMS },
    });
    if (previous) URL.revokeObjectURL(previous);
  },

  replaceSettings: (settings) => set({ settings, imageParams: initialImageParams(settings) }),
}));

let initialized = false;

/**
 * Вызывается один раз при старте: применяет сохранённые настройки, подписывается на изменения
 * (сохранение в localStorage + CSS-переменные) и на смену системной темы.
 */
export function initSettings(): void {
  if (initialized) return;
  initialized = true;

  const render = () => {
    const { settings, imageUrl } = useSettingsStore.getState();
    applySettings(settings, imageUrl);
  };
  render();

  let lastSettings = useSettingsStore.getState().settings;
  useSettingsStore.subscribe((state) => {
    if (state.settings !== lastSettings) {
      lastSettings = state.settings;
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state.settings));
      } catch {
        /* localStorage недоступен или переполнен — настройки живут до перезагрузки */
      }
    }
    render();
  });

  if (typeof window.matchMedia === 'function') {
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (useSettingsStore.getState().settings.theme === 'system') render();
    });
  }

  void loadBackgroundImage().then((blob) => {
    useSettingsStore.setState({
      imageUrl: blob ? URL.createObjectURL(blob) : null,
      imageChecked: true,
    });
  });
}
