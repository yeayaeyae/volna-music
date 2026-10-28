import { Heart } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
  const cached = useIsLiked(trackId);
  // подписка TanStack Query доставляет изменения кэша с задержкой в тик; клик показываем сразу
  const [local, setLocal] = useState<boolean | null>(null);
  const [seen, setSeen] = useState(cached);
  if (seen !== cached) {
    // кэш догнал клик (или откатился при ошибке) — дальше правда в нём
    setSeen(cached);
    setLocal(null);
  }
  const liked = local ?? cached;
  const { toggle } = useSetLike(trackId);
  const requireLogin = useRequireLogin();
  // «пульс» только при реальном включении лайка, а не когда готовый лайк отрисовался в списке
  const prev = useRef(liked);
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    if (liked && !prev.current) setPulse(true);
    prev.current = liked;
  }, [liked]);

  return (
    <button
      type="button"
      className={`icon-btn like-btn${liked ? ' like-btn--on' : ''}${pulse ? ' like-btn--pulse' : ''} ${className}`.trim()}
      aria-label={title ? `Нравится: ${title}` : 'Нравится'}
      aria-pressed={liked}
      onAnimationEnd={() => setPulse(false)}
      onClick={() => {
        if (requireLogin()) setLocal(toggle());
      }}
    >
      <Heart size={size} aria-hidden="true" fill={liked ? 'currentColor' : 'none'} />
    </button>
  );
}
