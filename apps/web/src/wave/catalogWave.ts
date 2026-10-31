import type { TrackDto, TrackSort } from '@volna/shared';
import { getTracksPage, type Page } from '../catalog/api';
import { withoutPreviews } from '../catalog/preview';

/**
 * Источник треков для «Моей волны». Интерфейс намеренно узкий: в неделю 7 его заменит
 * реализация поверх `GET /wave` (рекомендации на сервере), остальной код волны не изменится.
 */
export interface WaveSource {
  /** Следующая порция треков без повторов с уже отданными (порядок перемешан). */
  load(count: number): Promise<TrackDto[]>;
}

type FetchPage = (sort: TrackSort, page: number, limit: number) => Promise<Page<TrackDto>>;

const PAGE_LIMIT = 25;
/** Сколько страниц подряд максимум запрашиваем за один load (защита от бесконечного цикла). */
const MAX_ROUNDS = 6;

export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Временная волна: популярные плюс новые треки каталога вперемешку. Пока серверных рекомендаций
 * нет, этого достаточно: ~50 треков на старт, затем подгрузка. Когда каталог кончился, список
 * «забывается» и круг начинается заново (с новым перемешиванием).
 */
export function createCatalogWaveSource(
  fetchPage: FetchPage = getTracksPage,
  random: () => number = Math.random,
): WaveSource {
  const seen = new Set<number>();
  const next: Record<'popular' | 'new', number> = { popular: 1, new: 1 };
  const done: Record<'popular' | 'new', boolean> = { popular: false, new: false };

  async function fetchRound(): Promise<TrackDto[]> {
    const kinds = (['popular', 'new'] as const).filter((k) => !done[k]);
    const pages = await Promise.all(
      kinds.map(async (k) => {
        const page = await fetchPage(k, next[k], PAGE_LIMIT);
        next[k] += 1;
        if (page.items.length === 0 || page.meta.page * page.meta.limit >= page.meta.total) {
          done[k] = true;
        }
        return page.items;
      }),
    );
    return pages.flat();
  }

  return {
    async load(count) {
      const out: TrackDto[] = [];
      let restarted = false;
      for (let round = 0; round < MAX_ROUNDS && out.length < count; round++) {
        if (done.popular && done.new) {
          // уже набрали сколько нашлось — отдаём; новый круг начинаем только на следующем вызове
          if (out.length > 0 || restarted) break;
          restarted = true;
          seen.clear();
          next.popular = 1;
          next.new = 1;
          done.popular = false;
          done.new = false;
        }
        for (const t of withoutPreviews(await fetchRound())) {
          if (seen.has(t.id)) continue;
          seen.add(t.id);
          out.push(t);
        }
      }
      return shuffled(out, random); // превью (30 с) отфильтрованы выше
    },
  };
}
