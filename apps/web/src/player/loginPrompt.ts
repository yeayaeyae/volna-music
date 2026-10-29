import { create } from 'zustand';

/**
 * Приглашение «Войдите, чтобы сохранять музыку»: слушать можно без входа, а лайки, плейлисты и коллекция — только вошедшим. Диалог рисует components/LoginPromptDialog.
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
