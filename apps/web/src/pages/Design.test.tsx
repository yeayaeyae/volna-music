import { describe, expect, it } from 'vitest';
import { makeAlbumDto, makeArtistDto } from '../test/helpers';
import { greeting } from './HomePage';
import { pickBest } from './SearchPage';

describe('greeting', () => {
  it('меняется по времени суток', () => {
    expect(greeting(7)).toBe('Доброе утро');
    expect(greeting(13)).toBe('Добрый день');
    expect(greeting(20)).toBe('Добрый вечер');
    expect(greeting(2)).toBe('Доброй ночи');
  });
});

describe('pickBest', () => {
  const artists = [
    makeArtistDto(1, { name: 'Волна', slug: 'volna' }),
    makeArtistDto(2, { name: 'Лето', slug: 'leto' }),
  ];
  const albums = [makeAlbumDto(4, { title: 'Летать' })];

  it('предпочитает артиста, чьё имя начинается с запроса', () => {
    expect(pickBest('лет', artists, albums)).toMatchObject({ kind: 'artist' });
    expect((pickBest('лет', artists, albums) as { artist: { id: number } }).artist.id).toBe(2);
  });

  it('иначе берёт альбом с таким началом, иначе первого артиста', () => {
    expect(pickBest('лета', [artists[0]!], albums)).toMatchObject({ kind: 'album' });
    expect(pickBest('zzz', artists, [])).toMatchObject({ kind: 'artist' });
    expect(pickBest('zzz', [], albums)).toBeNull();
  });
});
