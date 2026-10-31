import { create } from 'zustand';

export type ToastKind = 'info' | 'error' | 'success';

export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
  /** Необязательная кнопка действия в тосте (например, «Включить»). */
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastState {
  toasts: Toast[];
  push: (message: string, kind?: ToastKind, timeoutMs?: number, action?: ToastAction) => void;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (message, kind = 'info', timeoutMs = 5000, action) => {
    const id = nextId++;
    // не плодим одинаковые тосты подряд (например, при серии ошибок воспроизведения)
    const last = get().toasts.at(-1);
    if (last && last.message === message) {
      set({ toasts: [...get().toasts.slice(0, -1), { id, message, kind, action }] });
    } else {
      set({ toasts: [...get().toasts.slice(-3), { id, message, kind, action }] });
    }
    if (timeoutMs > 0) setTimeout(() => get().dismiss(id), timeoutMs);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export function pushToast(
  message: string,
  kind: ToastKind = 'info',
  timeoutMs?: number,
  action?: ToastAction,
) {
  useToastStore.getState().push(message, kind, timeoutMs, action);
}
