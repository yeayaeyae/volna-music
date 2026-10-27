import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { formatPageTitle, usePageTitle } from './usePageTitle';

function Page({ name }: { name?: string | null }) {
  usePageTitle(name);
  return null;
}

describe('usePageTitle', () => {
  it('formatPageTitle: «<Страница> — Volna», пустое название — просто Volna', () => {
    expect(formatPageTitle('Поиск')).toBe('Поиск — Volna');
    expect(formatPageTitle('  Рок  ')).toBe('Рок — Volna');
    expect(formatPageTitle('')).toBe('Volna');
    expect(formatPageTitle(undefined)).toBe('Volna');
    expect(formatPageTitle(null)).toBe('Volna');
  });

  it('ставит и обновляет document.title', () => {
    const { rerender } = render(<Page name="Альбом" />);
    expect(document.title).toBe('Альбом — Volna');
    rerender(<Page name="Лето" />);
    expect(document.title).toBe('Лето — Volna');
    rerender(<Page />);
    expect(document.title).toBe('Volna');
  });
});
