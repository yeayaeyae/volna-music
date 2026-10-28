import { playCatalogTracks } from '../catalog/playback';
import { toRemoteTrack } from '../catalog/playerTrack';
import { usePlayerStore } from '../player/playerStore';
import { pushToast } from '../toast/toastStore';
import { createCatalogWaveSource, type WaveSource } from './catalogWave';

/** Сколько треков в очереди на старте волны и при каждой подгрузке. */
export const WAVE_START_SIZE = 50;
export const WAVE_TOPUP_SIZE = 25;
/** Когда до конца очереди осталось не больше стольки треков, подгружаем следующую порцию. */
export const WAVE_TOPUP_AT = 5;

let unwatch: (() => void) | null = null;

/** Играет ли сейчас очередь, запущенная волной (источник listen = `wave`). */
export function isWaveTrack(state: ReturnType<typeof usePlayerStore.getState>): boolean {
  return state.queue[state.index]?.remote?.context === 'wave';
}

/** Подгружает треки в конец очереди, пока играет волна; перестаёт следить, когда запустили что-то другое. */
function watchQueue(source: WaveSource): void {
  unwatch?.();
  let loading = false;
  const stop = usePlayerStore.subscribe((state) => {
    if (state.index < 0) return;
    if (!isWaveTrack(state)) {
      stop();
      if (unwatch === stop) unwatch = null;
      return;
    }
    if (loading || state.queue.length - state.index > WAVE_TOPUP_AT) return;
    loading = true;
    source
      .load(WAVE_TOPUP_SIZE)
      .then((more) => {
        if (more.length > 0 && isWaveTrack(usePlayerStore.getState())) {
          usePlayerStore.getState().addToQueue(more.map((t) => toRemoteTrack(t, 'wave')));
        }
      })
      .catch(() => undefined) // не вышло сейчас — повторим на следующем треке
      .finally(() => {
        loading = false;
      });
  });
  unwatch = stop;
}

/**
 * Запускает волну: ~50 перемешанных треков, источник listen — `wave`.
 * Возвращает false, если запустить нечего или не удалось загрузить.
 */
export async function startWave(source: WaveSource = createCatalogWaveSource()): Promise<boolean> {
  try {
    const tracks = await source.load(WAVE_START_SIZE);
    if (tracks.length === 0) {
      pushToast('В каталоге пока нет треков для волны', 'info');
      return false;
    }
    playCatalogTracks(tracks, 0, 'wave');
    watchQueue(source);
    return true;
  } catch {
    pushToast('Не удалось запустить волну. Попробуйте ещё раз.', 'error');
    return false;
  }
}
