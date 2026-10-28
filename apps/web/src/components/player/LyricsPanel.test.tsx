import type { ParsedLyrics } from '@volna/shared';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAudio, usePlayerStore } from '../../player/playerStore';
import { LyricsPanel } from './LyricsPanel';

const synced: ParsedLyrics = {
  format: 'lrc',
  lines: [
    {
      startMs: 1000,
      endMs: 5000,
      text: 'Ветер уносит снег',
      words: [
        { startMs: 1000, text: 'Ветер ' },
        { startMs: 2000, text: 'уносит ' },
        { startMs: 4000, text: 'снег' },
      ],
    },
    { startMs: 5000, endMs: 9000, text: '' },
    { startMs: 9000, endMs: null, text: 'Тихий берег' },
  ],
};

function setTime(sec: number) {
  Object.defineProperty(getAudio(), 'currentTime', { value: sec, configurable: true, writable: true });
}

const seek = vi.fn();
beforeEach(() => {
  seek.mockClear();
  usePlayerStore.setState({ seek });
  setTime(0);
});
afterEach(() => setTime(0));

describe('LyricsPanel', () => {
  it('панель - region с заголовком «Текст песни»', () => {
    render(<LyricsPanel lyrics={synced} />);
    expect(screen.getByRole('region', { name: 'Текст песни' })).toBeInTheDocument();
  });

  it('текущая строка помечена aria-current, остальные нет', () => {
    setTime(1.5);
    render(<LyricsPanel lyrics={synced} />);
    const current = screen.getByRole('button', { name: 'Ветер уносит снег' });
    expect(current).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: 'Тихий берег' })).not.toHaveAttribute('aria-current');
  });

  it('клик по строке перематывает на её startMs (в секундах)', () => {
    render(<LyricsPanel lyrics={synced} />);
    fireEvent.click(screen.getByRole('button', { name: 'Тихий берег' }));
    expect(seek).toHaveBeenCalledWith(9);
  });

  it('строки - кнопки (Tab и Enter работают нативно)', () => {
    render(<LyricsPanel lyrics={synced} />);
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('пауза показана как «♪ ♪ ♪» и скрыта от скринридера', () => {
    render(<LyricsPanel lyrics={synced} />);
    const pause = document.querySelector('.lyrics__item--pause')!;
    expect(pause.textContent).toBe('♪ ♪ ♪');
    expect(pause).toHaveAttribute('aria-hidden', 'true');
  });

  it('заливка слова обновляется через CSS-переменную без смены строки', async () => {
    setTime(1.5);
    render(<LyricsPanel lyrics={synced} />);
    const line = screen.getByRole('button', { name: 'Ветер уносит снег' });
    const words = within(line).getAllByText(/\S/);
    await waitFor(() => expect(words[0]!.style.getPropertyValue('--p')).toBe('0.5'));
    expect(words[1]!.style.getPropertyValue('--p')).toBe('0');
    setTime(2.5);
    await waitFor(() => expect(words[0]!.style.getPropertyValue('--p')).toBe('1'));
    expect(words[1]!.style.getPropertyValue('--p')).toBe('0.25');
  });

  it('смена времени переносит aria-current на другую строку', async () => {
    setTime(1.5);
    render(<LyricsPanel lyrics={synced} />);
    setTime(9.5);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Тихий берег' })).toHaveAttribute('aria-current', 'true'),
    );
  });

  it('ручная прокрутка показывает «Вернуться к текущей строке»', () => {
    const { container } = render(<LyricsPanel lyrics={synced} />);
    expect(screen.queryByRole('button', { name: /Вернуться/ })).toBeNull();
    fireEvent.wheel(container.querySelector('.lyrics__scroll')!);
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к текущей строке' }));
    expect(screen.queryByRole('button', { name: /Вернуться/ })).toBeNull();
  });

  it('plain: просто текст с пометкой, без подсветки и кнопок', () => {
    const plain: ParsedLyrics = {
      format: 'plain',
      lines: [
        { startMs: 0, endMs: null, text: 'Первая' },
        { startMs: 0, endMs: null, text: 'Вторая' },
        { startMs: 0, endMs: null, text: '' },
        { startMs: 0, endMs: null, text: 'Третья' },
      ],
    };
    render(<LyricsPanel lyrics={plain} />);
    expect(screen.getByText('Текст без синхронизации')).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(0);
    expect(document.querySelectorAll('.lyrics__stanza')).toHaveLength(2);
  });

  it('пока текст грузится, показывает заглушку', () => {
    render(<LyricsPanel lyrics={null} />);
    expect(screen.getByText('Загружаем текст…')).toBeInTheDocument();
  });
});
