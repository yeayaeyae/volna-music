import { create } from 'zustand';

/**
 * Приглашение «Войдите, чтобы слушать»: каталог доступен гостям, а звук — только вошедшим
 * (docs/API.md: stream-url требует Bearer). Диалог рисует components/LoginPromptDialog.
 */
export const useLoginPrompt = create<{ open: boolean; show: () => void; hide: () => void }>(
  (set) => ({
    open: false,
    show: () => set({ open: true }),
    hide: () => set({ open: false }),
  }),
);

export function showLoginPrompt(): void {
  useLoginPrompt.getState().show();
}
