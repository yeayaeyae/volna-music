import type { GenreDto } from '@volna/shared';
import type { CSSProperties } from 'react';
import { Link } from '../TransitionLink';
import { countLabel } from '../../lib/format';

/** Оттенок плитки из slug: у жанра всегда один и тот же цвет. Фон тёмный — белый текст ≥ 4.5:1. */
export function genreHue(slug: string): number {
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

export function GenreTile({ genre }: { genre: GenreDto }) {
  const style = { '--hue': genreHue(genre.slug) } as CSSProperties;
  return (
    <Link to={`/genre/${encodeURIComponent(genre.slug)}`} className="genre-tile" style={style}>
      {/* lang="ru" + hyphens: auto: длинное слово переносится по слогам, а не посреди слога */}
      <span className="genre-tile__name" lang="ru">
        {genre.name}
      </span>
      <span className="genre-tile__count">
        {countLabel(genre.trackCount, ['трек', 'трека', 'треков'])}
      </span>
    </Link>
  );
}
