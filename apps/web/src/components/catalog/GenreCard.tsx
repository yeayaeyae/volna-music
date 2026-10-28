import type { GenreDto } from '@volna/shared';
import type { CSSProperties } from 'react';
import { countLabel } from '../../lib/format';
import { Cover } from '../player/parts';
import { Link } from '../TransitionLink';
import { genreHue } from './GenreTile';

/**
 * Крупная плитка жанра для обзора в поиске: градиент своего цвета, название сверху слева,
 * в правом нижнем углу 2–3 повёрнутые обложки, которые медленно «плавают» и разъезжаются при наведении.
 * `index` сдвигает фазу плавания, чтобы плитки двигались не в такт.
 */
export function GenreCard({
  genre,
  covers,
  index,
  large = false,
}: {
  genre: GenreDto;
  covers: string[];
  index: number;
  large?: boolean;
}) {
  const style = { '--hue': genreHue(genre.slug), '--i': index } as CSSProperties;
  return (
    <Link
      to={`/genre/${encodeURIComponent(genre.slug)}`}
      className={`genre-card${large ? ' genre-card--large' : ''}`}
      style={style}
    >
      <span className="genre-card__name" lang="ru">
        {genre.name}
      </span>
      <span className="genre-card__count">
        {countLabel(genre.trackCount, ['трек', 'трека', 'треков'])}
      </span>
      {covers.length > 0 && (
        <span className="genre-card__covers" aria-hidden="true">
          {covers.slice(0, 3).map((url, n) => (
            <span key={url} className={`gcover gcover--${n + 1}`}>
              <span className="gcover__float">
                <Cover url={url} className="gcover__img" />
              </span>
            </span>
          ))}
        </span>
      )}
    </Link>
  );
}
