import { describe, expect, it } from 'vitest';
import {
  checkAudioFile,
  getExtension,
  looksLikeAudio,
  mimeForFile,
  resolveExtension,
} from './formats';

const yes = () => true;
const no = () => false;

describe('checkAudioFile', () => {
  it.each(['a.mp3', 'a.FLAC', 'a.ogg', 'a.opus', 'a.wav', 'a.m4a', 'a.aac'])(
    '%s поддерживается',
    (name) => {
      expect(checkAudioFile({ name, type: '' }, yes)).toBe('ok');
    },
  );

  it.each(['doc.pdf', 'movie.wmv', 'song.wma', 'noext', 'x.mp4'])(
    '%s не поддерживается',
    (name) => {
      expect(checkAudioFile({ name, type: '' }, yes)).toBe('unsupported');
    },
  );

  it('формат из списка, но браузер его не играет → unsupported', () => {
    expect(checkAudioFile({ name: 'a.flac', type: 'audio/flac' }, no)).toBe('unsupported');
  });

  it('файл без расширения определяется по MIME', () => {
    expect(checkAudioFile({ name: 'track', type: 'audio/mpeg' }, yes)).toBe('ok');
    expect(resolveExtension({ name: 'track', type: 'audio/mpeg' })).toBe('mp3');
  });
});

describe('вспомогательные', () => {
  it('getExtension', () => {
    expect(getExtension('a.b.MP3')).toBe('mp3');
    expect(getExtension('.hidden')).toBe('');
    expect(getExtension('end.')).toBe('');
  });
  it('mimeForFile берёт MIME по расширению', () => {
    expect(mimeForFile({ name: 'a.m4a', type: '' })).toBe('audio/mp4');
  });
  it('looksLikeAudio отсекает обложки и текст, но видит прочие аудио', () => {
    expect(looksLikeAudio({ name: 'cover.jpg', type: 'image/jpeg' })).toBe(false);
    expect(looksLikeAudio({ name: 'notes.txt', type: '' })).toBe(false);
    expect(looksLikeAudio({ name: 'a.wma', type: '' })).toBe(true);
    expect(looksLikeAudio({ name: 'a.mp3', type: '' })).toBe(true);
  });
});
