/** Индикатор «играет сейчас»: три столбика (анимированы, пока звучит; на паузе — неподвижны). */
export function NowPlayingBars({ playing }: { playing: boolean }) {
  return (
    <span className={playing ? 'eq eq--playing' : 'eq'} aria-hidden="true">
      <span className="eq__bar" />
      <span className="eq__bar" />
      <span className="eq__bar" />
    </span>
  );
}
