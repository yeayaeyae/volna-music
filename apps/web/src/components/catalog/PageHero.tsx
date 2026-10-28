import type { CSSProperties, ReactNode } from 'react';
import { useCoverColor } from '../../lib/dominantColor';

/**
 * Шапка страницы альбома, артиста и плейлиста. Градиент берётся из доминирующего цвета обложки
 * (CSS-переменная `--hero`); если цвет получить нельзя (SVG демо-каталога, нет CORS), — из акцента.
 */
export function PageHero({
  coverUrl,
  className = '',
  children,
}: {
  coverUrl: string | null | undefined;
  className?: string;
  children: ReactNode;
}) {
  const color = useCoverColor(coverUrl);
  const style = { '--hero': color ?? 'var(--accent)' } as CSSProperties;
  return (
    <header className={`entity__head hero ${className}`.trim()} style={style}>
      {children}
    </header>
  );
}
