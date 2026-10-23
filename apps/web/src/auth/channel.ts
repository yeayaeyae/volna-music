import type { AuthResponse } from '@volna/shared';
import { isAuthResponse } from './authStore';

/** Сообщения между вкладками (BroadcastChannel `volna-auth`). */
export type AuthMessage = { type: 'session'; auth: AuthResponse } | { type: 'logout' };

export const AUTH_CHANNEL_NAME = 'volna-auth';

let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (channel) return channel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
  } catch {
    channel = null;
  }
  return channel;
}

/** Отправляет сообщение другим вкладкам (в эту же вкладку оно не приходит). */
export function broadcastAuth(message: AuthMessage): void {
  try {
    getChannel()?.postMessage(message);
  } catch {
    /* канал закрыт или данные не клонируются — другие вкладки узнают при следующем refresh */
  }
}

/** Подписка на сообщения других вкладок. Возвращает функцию отписки. */
export function listenAuth(handler: (message: AuthMessage) => void): () => void {
  const ch = getChannel();
  if (!ch) return () => {};
  const onMessage = (e: MessageEvent) => {
    const data = e.data as { type?: unknown; auth?: unknown } | null;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'logout') handler({ type: 'logout' });
    else if (data.type === 'session' && isAuthResponse(data.auth)) {
      handler({ type: 'session', auth: data.auth });
    }
  };
  ch.addEventListener('message', onMessage);
  return () => ch.removeEventListener('message', onMessage);
}

/** Для тестов: закрыть канал и создать заново при следующем обращении. */
export function resetAuthChannel(): void {
  channel?.close();
  channel = null;
}
