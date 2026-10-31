import { Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatTime } from '../../lib/format';
import { AddToPlaylistButton } from '../library/AddToPlaylistButton';
import { LikeButton } from '../library/LikeButton';
import { PreviewBadge } from './PreviewBadge';
import { Cover } from '../player/parts';
import { NowPlayingBars } from './NowPlayingBars';

export interface TrackRowProps {
  title: string;
  /** Исполнители обычным текстом: для доступного имени кнопки. */
  artistText: string;
  /** Подпись под названием: ссылки на артистов (каталог) или просто текст (локальные файлы). */
  subtitle: ReactNode;
  /** Альбом: колонка на десктопе. */
  album?: ReactNode;
  /** Альбом: в подписи под названием на узком экране. */
  albumInline?: ReactNode;
  durationSec?: number | null | undefined;
  coverUrl?: string | undefined;
  /** Место в чарте: декоративная цифра слева от обложки. */
  rank?: number | undefined;
  /** Номер в альбоме вместо обложки. */
  number?: number | undefined;
  isCurrent: boolean;
  isPlaying: boolean;
  onPlay: () => void;
  /** id трека каталога: показывает сердечко и «Добавить в плейлист» (у локальных файлов нет). */
  trackId?: number | undefined;
  /** Дополнительный класс строки. */
  className?: string | undefined;
  /** Дополнительные кнопки справа (например, «Удалить»). */
  actions?: ReactNode;
  /** Превью 30 с: рядом с названием бейдж «Превью». */
  preview?: boolean | undefined;
}

/**
 * Строка трека для каталога и «Моих файлов». Кнопка воспроизведения одна на строку, её доступное имя
 * («Воспроизвести: Название — Исполнитель») задано aria-label, видимого текста в ней нет — поэтому
 * имя не расходится с видимой подписью (WCAG 2.5.3). Нажатие в любом месте строки запускает трек.
 */
export function TrackRow({
  title,
  artistText,
  subtitle,
  album,
  albumInline,
  durationSec,
  coverUrl,
  number,
  rank,
  isCurrent,
  isPlaying,
  onPlay,
  trackId,
  className,
  actions,
  preview,
}: TrackRowProps) {
  const action = isCurrent && isPlaying ? 'Пауза' : 'Воспроизвести';
  return (
    <li
      className={`track-row${isCurrent ? ' track-row--current' : ''}${className ? ` ${className}` : ''}`}
    >
      {rank !== undefined && (
        <span className="track-row__rank" data-rank={rank} aria-hidden="true" />
      )}
      <button
        type="button"
        className="track-row__main"
        aria-label={`${action}: ${title} — ${artistText}`}
        aria-current={isCurrent ? 'true' : undefined}
        onClick={onPlay}
      >
        {number !== undefined ? (
          <span
            className={isCurrent ? 'track-row__num track-row__num--playing' : 'track-row__num'}
            data-number={number}
            aria-hidden="true"
          >
            {isCurrent && <NowPlayingBars playing={isPlaying} />}
          </span>
        ) : (
          <span className="track-row__cover">
            <Cover url={coverUrl} className="cover--sm" />
            {isCurrent && (
              <span className="track-row__state" aria-hidden="true">
                {isPlaying ? <NowPlayingBars playing /> : <Play size={18} />}
              </span>
            )}
          </span>
        )}
      </button>
      <span className="track-row__text">
        <span className="track-row__title">
          {title}
          {preview && <PreviewBadge />}
        </span>
        <span className="track-row__sub">
          {subtitle}
          {albumInline && <span className="track-row__album-inline"> · {albumInline}</span>}
        </span>
      </span>
      <span className="track-row__album">{album}</span>
      <span className="track-row__dur">{formatTime(durationSec)}</span>
      {(trackId !== undefined || actions) && (
        <span className="track-row__actions">
          {trackId !== undefined && (
            <>
              <LikeButton trackId={trackId} title={title} />
              <AddToPlaylistButton trackId={trackId} title={title} />
            </>
          )}
          {actions}
        </span>
      )}
    </li>
  );
}
