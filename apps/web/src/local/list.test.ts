import { describe, expect, it } from 'vitest';
import type { LocalTrackRecord } from './db';
import { filterTracks, sortTracks } from './list';
import { UNKNOWN_ARTIST } from './names';

function rec(p: Partial<LocalTrackRecord> & { id: string }): LocalTrackRecord {
  return {
    fingerprint: p.id,
    fileName: `${p.id}.mp3`,
    ext: 'mp3',
    mime: 'audio/mpeg',
    size: 1,
    title: p.id,
    artist: 'A',
    album: '',
    addedAt: 0,
    storage: 'opfs',
    ...p,
  };
}

const list = [
  rec({
    id: '1',
    title: 'Яблоко',
    artist: 'Земфира',
    album: 'Вендетта',
    addedAt: 1,
    durationSec: 200,
  }),
  rec({ id: '2', title: 'Banana', artist: UNKNOWN_ARTIST, addedAt: 3, durationSec: 100 }),
  rec({ id: '3', title: 'арбуз', artist: 'Агата Кристи', album: 'Opium', addedAt: 2 }),
];

describe('filterTracks', () => {
  it('ищет без учёта регистра по названию, исполнителю и альбому', () => {
    expect(filterTracks(list, 'ЯБЛО').map((t) => t.id)).toEqual(['1']);
    expect(filterTracks(list, 'кристи').map((t) => t.id)).toEqual(['3']);
    expect(filterTracks(list, 'opium').map((t) => t.id)).toEqual(['3']);
  });
  it('пустой запрос возвращает всё, неудачный — пусто', () => {
    expect(filterTracks(list, '  ')).toHaveLength(3);
    expect(filterTracks(list, 'zzz')).toEqual([]);
  });
});

describe('sortTracks', () => {
  it('дата добавления: новые сверху / старые сверху', () => {
    expect(sortTracks(list, { key: 'addedAt', dir: 'desc' }).map((t) => t.id)).toEqual([
      '2',
      '3',
      '1',
    ]);
    expect(sortTracks(list, { key: 'addedAt', dir: 'asc' }).map((t) => t.id)).toEqual([
      '1',
      '3',
      '2',
    ]);
  });
  it('по названию: кириллица и латиница без учёта регистра', () => {
    const titles = sortTracks(list, { key: 'title', dir: 'asc' }).map((t) => t.title);
    expect(titles.indexOf('арбуз')).toBeLessThan(titles.indexOf('Яблоко'));
    expect(titles).toHaveLength(3);
  });
  it('трек без исполнителя — в конце в обоих направлениях', () => {
    expect(sortTracks(list, { key: 'artist', dir: 'asc' }).at(-1)?.id).toBe('2');
    expect(sortTracks(list, { key: 'artist', dir: 'desc' }).at(-1)?.id).toBe('2');
  });
  it('по длительности; треки без длительности в конце', () => {
    expect(sortTracks(list, { key: 'duration', dir: 'asc' }).map((t) => t.id)).toEqual([
      '2',
      '1',
      '3',
    ]);
  });
});
