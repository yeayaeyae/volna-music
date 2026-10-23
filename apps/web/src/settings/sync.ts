import type { UiSettings } from '@volna/shared';
import { create } from 'zustand';
import { useAuthStore } from '../auth/authStore';
import { loadRemote, saveRemote } from './remote';
import { hasStoredSettings, useSettingsStore } from './settingsStore';

/**
 * Синхронизация оформления с профилем (US-34).
 *  - после входа: GET /me/settings; isDefault=false → применяем серверные (сервер побеждает),
 *    isDefault=true → если у гостя были локальные настройки, отправляем их PUT-ом;
 *  - у вошедшего каждое изменение уходит PUT-ом с debounce 800 мс;
 *  - ошибка сети — настройки остаются локально, отправка повторится при следующем изменении
 *    (и при появлении сети), в интерфейсе — маленький индикатор;
 *  - выход оформление не сбрасывает.
 */

export const SETTINGS_SAVE_DEBOUNCE_MS = 800;

export type SyncStatus = 'idle' | 'saving' | 'error';

export const useSyncStore = create<{ status: SyncStatus }>(() => ({ status: 'idle' }));

function setStatus(status: SyncStatus) {
  if (useSyncStore.getState().status !== status) useSyncStore.setState({ status });
}

/** JSON с отсортированными ключами: порядок полей у сервера (jsonb) и у клиента может отличаться. */
function canonical(settings: UiSettings): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, val]) => [k, sort(val)]),
          )
        : v;
  return JSON.stringify(sort(settings));
}

let currentUserId: number | null = null;
/** Что сейчас лежит на сервере (по нашим сведениям); null — неизвестно. */
let lastSynced: string | null = null;
/** Первая загрузка после входа ещё не удалась — состояние сервера неизвестно. */
let needsInitial = false;
/** Первая синхронизация после входа закончена (успешно или нет): можно отправлять изменения. */
let ready = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let chain: Promise<void> = Promise.resolve();

function clearTimer() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

function isDirty(): boolean {
  return canonical(useSettingsStore.getState().settings) !== lastSynced;
}

function schedule() {
  clearTimer();
  if (currentUserId === null || !ready) return;
  if (!isDirty()) {
    setStatus('idle');
    return;
  }
  timer = setTimeout(() => {
    timer = null;
    void flushSettingsSave();
  }, SETTINGS_SAVE_DEBOUNCE_MS);
}

async function saveNow(): Promise<void> {
  if (currentUserId === null) return;
  const userId = currentUserId;
  const settings = useSettingsStore.getState().settings;
  const json = canonical(settings);
  if (json === lastSynced) {
    setStatus('idle');
    return;
  }
  setStatus('saving');
  try {
    await saveRemote(settings);
    if (currentUserId !== userId) return;
    lastSynced = json;
    needsInitial = false;
    setStatus('idle');
  } catch {
    // тихо: настройки остались локально, повтор — при следующем изменении или при появлении сети
    if (currentUserId === userId) setStatus('error');
  }
}

/** Отправить несохранённые изменения немедленно (например, перед выходом). Не бросает ошибок. */
export function flushSettingsSave(): Promise<void> {
  clearTimer();
  chain = chain.then(saveNow);
  return chain;
}

async function syncAfterLogin(userId: number): Promise<void> {
  try {
    const remote = await loadRemote();
    if (currentUserId !== userId) return;
    if (!remote.isDefault) {
      // сервер побеждает: применяем его настройки поверх локальных
      lastSynced = canonical(remote.settings);
      needsInitial = false;
      useSettingsStore.getState().replaceSettings(remote.settings);
    } else if (hasStoredSettings()) {
      // на сервере пусто, а гость уже настраивал оформление — отправляем локальное
      lastSynced = null;
      await saveNow();
    } else {
      // ничего не отправляем, действуют значения по умолчанию
      lastSynced = canonical(remote.settings);
      needsInitial = false;
    }
  } catch {
    if (currentUserId === userId) needsInitial = true;
  } finally {
    if (currentUserId === userId) {
      ready = true;
      // изменения, сделанные пока шла загрузка, не теряем (кроме случая «сервер побеждает»)
      if (!needsInitial) schedule();
    }
  }
}

function onAuthChange() {
  const { status, user } = useAuthStore.getState();
  const nextId = status === 'authed' && user ? user.id : null;
  if (nextId === currentUserId) return;

  clearTimer();
  currentUserId = nextId;
  lastSynced = null;
  needsInitial = false;
  ready = false;
  setStatus('idle');
  if (nextId !== null) void syncAfterLogin(nextId);
}

function onSettingsChange() {
  // изменения до готовности учтёт syncAfterLogin; без явного намерения пользователя повторно
  // загружать/затирать серверное состояние нельзя
  if (currentUserId === null || !ready) return;
  schedule();
}

function onOnline() {
  if (currentUserId === null) return;
  if (needsInitial) {
    ready = false;
    void syncAfterLogin(currentUserId);
  } else if (useSyncStore.getState().status === 'error') {
    void flushSettingsSave();
  }
}

/** Подписывается на вход/выход и на изменения настроек. Возвращает функцию отписки (для тестов). */
export function initSettingsSync(): () => void {
  const unsubAuth = useAuthStore.subscribe(onAuthChange);
  let lastSettings = useSettingsStore.getState().settings;
  const unsubSettings = useSettingsStore.subscribe((state) => {
    if (state.settings === lastSettings) return;
    lastSettings = state.settings;
    onSettingsChange();
  });
  window.addEventListener('online', onOnline);
  onAuthChange();

  return () => {
    unsubAuth();
    unsubSettings();
    window.removeEventListener('online', onOnline);
    clearTimer();
    currentUserId = null;
    lastSynced = null;
    needsInitial = false;
    ready = false;
    chain = Promise.resolve();
    setStatus('idle');
  };
}
