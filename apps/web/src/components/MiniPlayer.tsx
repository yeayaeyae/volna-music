// Заглушка мини-плеера: настоящий плеер с очередью появится на неделе 4
export function MiniPlayer() {
  return (
    <footer className="mini-player" aria-label="Плеер">
      <div className="mini-player__cover" />
      <div className="mini-player__info">
        <div className="mini-player__title">Ничего не играет</div>
        <div className="mini-player__artist">Выберите трек</div>
      </div>
      <button className="mini-player__play" type="button" aria-label="Воспроизвести" disabled>
        ▶
      </button>
    </footer>
  );
}
