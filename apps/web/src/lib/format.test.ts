import { describe, expect, it } from 'vitest';
import { artworkFor } from '../player/useMediaSession';
import { countLabel, formatTotalDuration, pluralForm } from './format';

describe('склонения', () => {
  it.each([
    [0, 'подписчиков'],
    [1, 'подписчик'],
    [2, 'подписчика'],
    [4, 'подписчика'],
    [5, 'подписчиков'],
    [11, 'подписчиков'],
    [12, 'подписчиков'],
    [21, 'подписчик'],
    [22, 'подписчика'],
    [111, 'подписчиков'],
    [101, 'подписчик'],
  ])('%i → %s', (n, word) => {
    expect(pluralForm(n, ['подписчик', 'подписчика', 'подписчиков'])).toBe(word);
  });

  it('countLabel', () => {
    expect(countLabel(3, ['трек', 'трека', 'треков'])).toBe('3 трека');
  });
});

describe('formatTotalDuration', () => {
  it('минуты и часы', () => {
    expect(formatTotalDuration(30)).toBe('1 мин');
    expect(formatTotalDuration(42 * 60)).toBe('42 мин');
    expect(formatTotalDuration(3600)).toBe('1 ч');
    expect(formatTotalDuration(3600 + 5 * 60)).toBe('1 ч 5 мин');
  });
});

describe('artworkFor (Media Session)', () => {
  it('обложка каталога — абсолютный адрес с типом по расширению', () => {
    const svg = artworkFor('/media/covers/demo/aurora.svg');
    expect(svg.src).toBe(`${window.location.origin}/media/covers/demo/aurora.svg`);
    expect(svg.type).toBe('image/svg+xml');
    expect(artworkFor('/media/covers/x.jpg').type).toBe('image/jpeg');
  });

  it('без обложки — значок приложения', () => {
    expect(artworkFor(undefined)).toMatchObject({ src: '/icon.svg', type: 'image/svg+xml' });
  });
});
