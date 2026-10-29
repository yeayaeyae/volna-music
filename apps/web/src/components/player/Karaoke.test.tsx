import type { ParsedLyrics } from '@volna/shared';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAudio, usePlayerStore } from '../../player/playerStore';
import { Karaoke } from './Karaoke';

const synced: ParsedLyrics = {
  format: 'lrc',
  lines: [
    { startMs: 1000, endMs: 5000, text: 'раз два три' },
    { startMs: 5000, endMs: 9000, text: '' },
    { startMs: 9000, endMs: 13_000, text: 'Тихий берег' },
    {
      startMs: 13_000,
      endMs: 17_000,
      text: 'Ветер уносит снег',
      words: [
        { startMs: 13_000, text: 'Ветер ' },
        { startMs: 14_000, text: 'уносит ' },
        { startMs: 16_000, text: 'снег' },
      ],
    },
  ],
};

function setTime(sec: number) {
  Object.defineProperty(getAudio(), 'currentTime', {
    value: sec,
    configurable: true,
    writable: true,
  });
}

const seek = vi.fn();
beforeEach(() => {
  seek.mockClear();
  usePlayerStore.setState({ seek });
  setTime(0);
});
afterEach(() => setTime(0));

const view = (lyrics: ParsedLyrics | null = synced) =>
  render(<Karaoke lyrics={lyrics} title="Название" artist="Артист" />);

describe('Karaoke', () => {
  it('секция «Текст песни», название и артист', () => {
    view();
    expect(screen.getByRole('region', { name: 'Текст песни' })).toBeInTheDocument();
    expect(screen.getByText('Артист')).toBeInTheDocument();
  });

  it('текущая строка помечена aria-current; соседние - кнопки, клик перематывает', () => {
    setTime(10);
    view();
    const cur = document.querySelector('[data-cur]')!;
    expect(cur).toHaveAttribute('aria-current', 'true');
    expect(cur).toHaveTextContent('Тихий берег');
    // предыдущая (пауза пропускается) и следующая
    fireEvent.click(screen.getByRole('button', { name: 'раз два три' }));
    expect(seek).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: 'Ветер уносит снег' }));
    expect(seek).toHaveBeenLastCalledWith(13);
  });

  it('до начала песни и во время паузы горят точки, а не текст', () => {
    view();
    expect(document.querySelector('[data-cur]')).toHaveTextContent('· · ·');
    // следующая строка уже видна
    expect(screen.getByRole('button', { name: 'раз два три' })).toBeInTheDocument();
  });

  it('во время паузы между строками тоже точки, вокруг - ближайшие строки с текстом', () => {
    setTime(6);
    view();
    expect(document.querySelector('[data-cur]')).toHaveTextContent('· · ·');
    expect(screen.getByRole('button', { name: 'раз два три' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Тихий берег' })).toBeInTheDocument();
  });

  it('без пословных таймингов слова делятся поровну на 85 % длительности строки', async () => {
    // строка 1000..5000: слова на 1000, 2133, 3267 мс, пение заканчивается на 4400 мс
    setTime(3.5);
    view();
    const spans = () => Array.from(document.querySelectorAll<HTMLElement>('[data-cur] .kw'));
    expect(spans()).toHaveLength(3);
    await waitFor(() => expect(spans()[1]!.style.getPropertyValue('--p')).toBe('1'));
    expect(spans()[0]!.style.getPropertyValue('--p')).toBe('1');
    expect(Number(spans()[2]!.style.getPropertyValue('--p'))).toBeCloseTo(0.21, 1);
  });

  it('пословные тайминги Enhanced LRC используются как есть', async () => {
    setTime(14.5);
    view();
    const spans = () => Array.from(document.querySelectorAll<HTMLElement>('[data-cur] .kw'));
    expect(spans().map((s) => s.dataset.text)).toEqual(['Ветер ', 'уносит ', 'снег']);
    // слово «уносит» идёт с 14 до 16 с: на 14,5 с заполнено на 25 %
    await waitFor(() => expect(spans()[1]!.style.getPropertyValue('--p')).toBe('0.25'));
    expect(spans()[0]!.style.getPropertyValue('--p')).toBe('1');
    expect(spans()[2]!.style.getPropertyValue('--p')).toBe('0');
  });

  it('текст без таймкодов показывается прокручиваемым блоком с пометкой', () => {
    view({ format: 'plain', lines: [{ startMs: 0, endMs: null, text: 'Просто текст' }] });
    expect(screen.getByText('Текст без синхронизации')).toBeInTheDocument();
    expect(screen.getByText('Просто текст')).toBeInTheDocument();
  });

  it('пока текст грузится - статус', () => {
    view(null);
    expect(screen.getByText('Загружаем текст…')).toBeInTheDocument();
  });
});
