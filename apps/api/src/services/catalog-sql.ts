import { QueryTypes } from 'sequelize';
import { sequelize } from '../db/sequelize.js';

/**
 * Общие куски SQL каталога. Правила видимости (docs/API.md, «Правила видимости») живут здесь,
 * чтобы списки, поиск, счётчики и витрина не разошлись.
 */

/**
 * Трек виден: опубликован, есть хотя бы один живой главный артист и нет удалённого главного.
 * `t` - алиас таблицы tracks во внешнем запросе.
 */
export function trackVisible(t = 't'): string {
  return `(${t}.status = 'published'
    AND EXISTS (
      SELECT 1 FROM track_artists vta JOIN artists va ON va.id = vta.artist_id
      WHERE vta.track_id = ${t}.id AND vta.role = 'main' AND va.deleted_at IS NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM track_artists dta JOIN artists da ON da.id = dta.artist_id
      WHERE dta.track_id = ${t}.id AND dta.role = 'main' AND da.deleted_at IS NOT NULL
    ))`;
}

/** Альбом виден: артист не удалён и есть хотя бы один видимый трек. `al` - алиас albums, `ar` - artists. */
export function albumVisible(al = 'al', ar = 'ar'): string {
  return `(${ar}.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM tracks vt WHERE vt.album_id = ${al}.id AND ${trackVisible('vt')}
  ))`;
}

/** Артист виден в списках: не удалён и есть хотя бы один видимый трек (любая роль). */
export function artistVisible(ar = 'ar'): string {
  return `(${ar}.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM track_artists vta2 JOIN tracks vt2 ON vt2.id = vta2.track_id
    WHERE vta2.artist_id = ${ar}.id AND ${trackVisible('vt2')}
  ))`;
}

export type Replacements = Record<string, unknown>;

export function select<T extends object>(sql: string, replacements: Replacements = {}) {
  return sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements });
}

export async function selectIds(sql: string, replacements: Replacements = {}): Promise<number[]> {
  const rows = await select<{ id: number }>(sql, replacements);
  return rows.map((row) => row.id);
}

export async function selectTotal(sql: string, replacements: Replacements = {}): Promise<number> {
  const rows = await select<{ total: number }>(sql, replacements);
  return rows[0]?.total ?? 0;
}

export function offsetOf(page: number, limit: number): number {
  return (page - 1) * limit;
}
