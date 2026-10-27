import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectContainer, extensionFor, hasValidSignature, verifyAudio } from './verify';

const bytes = (...parts: (string | number[])[]): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );

const wavHead = bytes('RIFF', [0, 0, 0, 0], 'WAVEfmt ');
const id3 = bytes('ID3', [3, 0, 0, 0, 0, 0, 10], new Array(10).fill(0));
const mpegFrame = [0xff, 0xfb, 0x90, 0x00];

describe('hasValidSignature', () => {
  it('wav: RIFF….WAVE', () => {
    expect(hasValidSignature(wavHead, 'wav')).toBe(true);
    expect(hasValidSignature(bytes('RIFF', [0, 0, 0, 0], 'AVI LIST'), 'wav')).toBe(false);
    expect(hasValidSignature(bytes('это совсем не WAV'), 'wav')).toBe(false);
    expect(hasValidSignature(new Uint8Array(0), 'wav')).toBe(false);
  });

  it('mp3: тег ID3 или кадр MPEG с допустимым заголовком', () => {
    expect(hasValidSignature(id3, 'mp3')).toBe(true);
    expect(hasValidSignature(Uint8Array.from(mpegFrame), 'mp3')).toBe(true);
    // мусор перед первым кадром допустим
    expect(hasValidSignature(bytes([1, 2, 3], mpegFrame), 'mp3')).toBe(true);
    expect(hasValidSignature(bytes('просто текст '.repeat(20)), 'mp3')).toBe(false);
    // 0xFF 0xFF: зарезервированная версия/слой — не кадр
    expect(hasValidSignature(Uint8Array.from([0xff, 0xff, 0xff, 0xff]), 'mp3')).toBe(false);
  });

  it('ogg/opus: OggS; flac: fLaC (в том числе после ID3); m4a: ftyp', () => {
    expect(hasValidSignature(bytes('OggS', [0, 2]), 'ogg')).toBe(true);
    expect(hasValidSignature(bytes('OggS', [0, 2]), 'opus')).toBe(true);
    expect(hasValidSignature(bytes('not ogg '), 'ogg')).toBe(false);

    expect(hasValidSignature(bytes('fLaC', [0, 0, 0, 34]), 'flac')).toBe(true);
    expect(hasValidSignature(bytes(Array.from(id3), 'fLaC'), 'flac')).toBe(true);
    expect(hasValidSignature(bytes('not flac'), 'flac')).toBe(false);

    expect(hasValidSignature(bytes([0, 0, 0, 24], 'ftypM4A '), 'm4a')).toBe(true);
    expect(hasValidSignature(bytes('not m4a not m4a'), 'm4a')).toBe(false);
  });

  it('aac: ADTS или ADIF', () => {
    expect(hasValidSignature(Uint8Array.from([0xff, 0xf1, 0x50, 0x80]), 'aac')).toBe(true);
    expect(hasValidSignature(bytes('ADIF'), 'aac')).toBe(true);
    expect(hasValidSignature(bytes('plain text'), 'aac')).toBe(false);
  });

  it('неизвестное расширение не проходит', () => {
    expect(hasValidSignature(wavHead, 'txt')).toBe(false);
  });
});

function file(name: string, content: Uint8Array, type = ''): File {
  return new File([content as BlobPart], name, { type });
}

describe('verifyAudio', () => {
  it('сигнатура не совпала → отклонён, даже если есть «длительность»', async () => {
    const res = await verifyAudio(file('text.wav', bytes('это текст'), 'audio/wav'), 12);
    expect(res.ok).toBe(false);
  });

  it('сигнатура есть и music-metadata вернул длительность → принят', async () => {
    const res = await verifyAudio(file('a.wav', wavHead, 'audio/wav'), 3.5);
    expect(res).toEqual({ ok: true, durationSec: 3.5, container: 'wav' });
  });

  describe('длительности нет — пробное декодирование', () => {
    afterEach(() => vi.unstubAllGlobals());

    const stubDecoder = (result: 'ok' | 'fail') => {
      const decode = vi.fn(async () => {
        if (result === 'fail') throw new DOMException('Unable to decode audio data');
        return { length: 44100, duration: 1 } as AudioBuffer;
      });
      class FakeOfflineContext {
        decodeAudioData = decode;
      }
      vi.stubGlobal('OfflineAudioContext', FakeOfflineContext);
      return decode;
    };

    it('декодировалось → принят, длительность берётся из декодера', async () => {
      const decode = stubDecoder('ok');
      const res = await verifyAudio(file('a.wav', wavHead, 'audio/wav'), undefined);
      expect(res).toEqual({ ok: true, durationSec: 1, container: 'wav' });
      expect(decode).toHaveBeenCalledTimes(1);
    });

    it('не декодировалось (обрезанный или повреждённый файл) → отклонён', async () => {
      stubDecoder('fail');
      const res = await verifyAudio(file('trunc.wav', wavHead, 'audio/wav'), undefined);
      expect(res.ok).toBe(false);
    });

    it('нулевая длительность считается отсутствием: идёт декодирование', async () => {
      const decode = stubDecoder('fail');
      const res = await verifyAudio(file('a.wav', wavHead, 'audio/wav'), 0);
      expect(res.ok).toBe(false);
      expect(decode).toHaveBeenCalledTimes(1);
    });

    it('при подтверждённой длительности декодирование не нужно', async () => {
      const decode = stubDecoder('fail');
      const res = await verifyAudio(file('a.wav', wavHead, 'audio/wav'), 2);
      expect(res.ok).toBe(true);
      expect(decode).not.toHaveBeenCalled();
    });
  });

  it('неподдерживаемое расширение → отклонён', async () => {
    const res = await verifyAudio(file('notes.txt', wavHead), 5);
    expect(res.ok).toBe(false);
  });
});

describe('detectContainer: формат по содержимому, а не по расширению (F-07)', () => {
  it('распознаёт контейнеры', () => {
    expect(detectContainer(wavHead)).toBe('wav');
    expect(detectContainer(Uint8Array.from(mpegFrame))).toBe('mp3');
    expect(detectContainer(id3)).toBe('mp3');
    expect(detectContainer(bytes('OggS', [0, 2]))).toBe('ogg');
    expect(detectContainer(bytes('fLaC', [0, 0, 0, 34]))).toBe('flac');
    expect(detectContainer(bytes(Array.from(id3), 'fLaC'))).toBe('flac');
    expect(detectContainer(bytes([0, 0, 0, 24], 'ftypM4A '))).toBe('m4a');
    expect(detectContainer(Uint8Array.from([0xff, 0xf1, 0x50, 0x80]))).toBe('aac');
  });

  it('текст и пустой файл — не аудио', () => {
    expect(detectContainer(bytes('это текст, а не звук '.repeat(10)))).toBeNull();
    expect(detectContainer(new Uint8Array(0))).toBeNull();
  });

  it('extensionFor: верное расширение сохраняется, неверное заменяется по содержимому', () => {
    expect(extensionFor('wav', 'wav')).toBe('wav');
    expect(extensionFor('opus', 'ogg')).toBe('opus');
    expect(extensionFor('wav', 'mp3')).toBe('mp3');
    expect(extensionFor('mp3', 'wav')).toBe('wav');
  });

  it('verifyAudio: mp3 под именем .wav принимается (вместе с длительностью)', async () => {
    const res = await verifyAudio(file('song.wav', Uint8Array.from(mpegFrame), 'audio/wav'), 4);
    expect(res).toEqual({ ok: true, durationSec: 4, container: 'mp3' });
  });

  it('verifyAudio: wav под именем .mp3 принимается', async () => {
    const res = await verifyAudio(file('song.mp3', wavHead, 'audio/mpeg'), 3);
    expect(res).toMatchObject({ ok: true, container: 'wav' });
  });
});
