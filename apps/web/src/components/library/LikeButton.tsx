import { Heart } from 'lucide-react';
import { useIsLiked, useSetLike } from '../../library/likes';
import { useRequireLogin } from '../../library/useRequireLogin';

interface Props {
  trackId: number;
  /** Название трека для доступного имени; без него — просто «Нравится». */
  title?: string;
  size?: number;
  className?: string;
}

/**
 * Сердечко «Нравится». Имя кнопки постоянное, состояние — в aria-pressed.
 * Оптимистично: меняется сразу, при ошибке откатывается (см. useSetLike).
 */
export function LikeButton({ trackId, title, size = 20, className = '' }: Props) {
  const liked = useIsLiked(trackId);
  const { mutate } = useSetLike(trackId);
  const requireLogin = useRequireLogin();

  return (
    <button
      type="button"
      className={`icon-btn like-btn${liked ? ' like-btn--on' : ''} ${className}`.trim()}
      aria-label={title ? `Нравится: ${title}` : 'Нравится'}
      aria-pressed={liked}
      onClick={() => {
        if (requireLogin()) mutate(!liked);
      }}
    >
      <Heart size={size} aria-hidden="true" fill={liked ? 'currentColor' : 'none'} />
    </button>
  );
}
