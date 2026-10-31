import type {
  AuthResponse,
  LoginInput,
  RegisterInput,
  YandexCallbackInput,
  YandexUrlResponse,
} from '@volna/shared';
import { apiRequest } from '../api/client';
import { errorMessage } from '../api/errors';
import { selectCurrentTrack, usePlayerStore } from '../player/playerStore';
import { queryClient } from '../queryClient';
import { flushSettingsSave } from '../settings/sync';
import { pushToast } from '../toast/toastStore';
import { useAuthStore } from './authStore';
import { broadcastAuth, listenAuth } from './channel';
import { dropSession, refreshSession } from './refresh';
import { shouldTryRefresh } from './sessionHint';

let started = false;

/**
 * Выход в другой вкладке: защищённый поток каталога больше не наш. Если играет трек каталога — пауза,
 * затем все треки каталога убираются из очереди (ссылки на поток привязаны к сессии). Локальные файлы
 * гостю доступны, их очередь и воспроизведение не трогаем.
 */
export function stopRemotePlayback(): void {
  const player = usePlayerStore.getState();
  const remoteIds = player.queue.filter((t) => t.source === 'remote').map((t) => t.id);
  if (remoteIds.length === 0) return;
  if (selectCurrentTrack(player)?.source === 'remote') player.pause();
  player.removeFromQueue(remoteIds);
}

/**
 * Вызывается один раз при старте приложения: слушает другие вкладки и тихо пробует refresh.
 * Успех — пользователь вошёл; 401 — гость (без ошибок в UI); сеть/5xx — тоже гость, повтор при online.
 */
export function initAuth(): void {
  if (started) return;
  started = true;

  listenAuth((message) => {
    const store = useAuthStore.getState();
    if (message.type === 'session') {
      store.setSession(message.auth);
    } else if (store.status !== 'guest') {
      stopRemotePlayback();
      store.clear();
      queryClient.clear();
    }
  });

  const bootstrap = async () => {
    // гость, который здесь не входил: refresh не нужен (не плодим 401 в консоли)
    if (!shouldTryRefresh()) {
      useAuthStore.getState().clear();
      return;
    }
    const outcome = await refreshSession();
    if (outcome === 'failed' && useAuthStore.getState().status === 'loading') {
      // сервер недоступен: показываем интерфейс как гостю, но при появлении сети пробуем снова
      useAuthStore.getState().clear();
      window.addEventListener(
        'online',
        () => {
          if (useAuthStore.getState().status === 'guest') void refreshSession();
        },
        { once: true },
      );
    }
  };
  void bootstrap();
}

/** Для тестов. */
export function resetAuthInit(): void {
  started = false;
}

export function completeAuth(auth: AuthResponse): void {
  useAuthStore.getState().setSession(auth);
  broadcastAuth({ type: 'session', auth });
}

export async function login(input: LoginInput): Promise<void> {
  const { data } = await apiRequest<AuthResponse>('/auth/login', {
    method: 'POST',
    json: input,
    auth: false,
  });
  completeAuth(data);
}

export async function register(input: RegisterInput): Promise<void> {
  const { data } = await apiRequest<AuthResponse>('/auth/register', {
    method: 'POST',
    json: input,
    auth: false,
  });
  completeAuth(data);
}

export async function loginWithYandex(input: YandexCallbackInput): Promise<void> {
  const { data } = await apiRequest<AuthResponse>('/auth/yandex/callback', {
    method: 'POST',
    json: input,
    auth: false,
  });
  completeAuth(data);
}

export async function fetchYandexUrl(): Promise<string> {
  const { data } = await apiRequest<YandexUrlResponse>('/auth/yandex/url', { auth: false });
  return data.url;
}

/**
 * Выход: плеер на паузу, дослать несохранённые настройки, POST /auth/logout (отзывает текущий refresh),
 * очистить стор и кэш запросов, сообщить другим вкладкам. Оформление не сбрасывается.
 * Если сервер недоступен, сессию не сбрасываем — иначе refresh-cookie остался бы жив без ведома пользователя.
 */
export async function logout(): Promise<boolean> {
  usePlayerStore.getState().pause();
  await flushSettingsSave().catch(() => undefined);
  try {
    await apiRequest<null>('/auth/logout', { method: 'POST', auth: false });
  } catch (e) {
    pushToast(`Не удалось выйти. ${errorMessage(e)}`, 'error');
    return false;
  }
  dropSession({ broadcast: true });
  return true;
}
