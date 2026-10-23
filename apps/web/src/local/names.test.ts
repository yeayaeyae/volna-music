import { describe, expect, it } from 'vitest';
import { resolveTrackText, titleFromFileName, UNKNOWN_ARTIST } from './names';

describe('titleFromFileName', () => {
  it('убирает расширение', () => {
    expect(titleFromFileName('Song.mp3')).toBe('Song');
    expect(titleFromFileName('Моя песня.FLAC')).toBe('Моя песня');
  });
  it('оставляет точки внутри имени', () => {
    expect(titleFromFileName('Mr. Brightside.m4a')).toBe('Mr. Brightside');
  });
  it('заменяет подчёркивания и схлопывает пробелы', () => {
    expect(titleFromFileName('my_cool__song.ogg')).toBe('my cool song');
  });
  it('отбрасывает путь', () => {
    expect(titleFromFileName('Album/01 Track.mp3')).toBe('01 Track');
  });
  it('файл без расширения и скрытый файл', () => {
    expect(titleFromFileName('noext')).toBe('noext');
    expect(titleFromFileName('.mp3')).toBe('.mp3');
  });
  it('пустое имя → запасное название', () => {
    expect(titleFromFileName('___.mp3')).toBe('Без названия');
  });
});

describe('resolveTrackText', () => {
  it('без тегов: название из файла, артист «Неизвестный исполнитель», альбом пуст', () => {
    expect(resolveTrackText('track_one.mp3', {})).toEqual({
      title: 'track one',
      artist: UNKNOWN_ARTIST,
      album: '',
    });
  });
  it('частичные теги дополняются запасными значениями', () => {
    expect(resolveTrackText('x.mp3', { title: 'Real', artist: '  ', album: 'LP' })).toEqual({
      title: 'Real',
      artist: UNKNOWN_ARTIST,
      album: 'LP',
    });
  });
});
