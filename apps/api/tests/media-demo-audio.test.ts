import { describe, expect, it } from 'vitest';
import { buildDemoCatalog, demoTotals } from '../src/media/demo/catalog-data.js';
import { renderCoverSvg, wrapTitle } from '../src/media/demo/cover-svg.js';
import { encodeMp3, looksLikeMp3 } from '../src/media/demo/mp3.js';
import { SAMPLE_RATE, synthTrack, type SynthSpec } from '../src/media/demo/synth.js';
import { encodeWav, readWavInfo } from '../src/media/demo/wav.js';

const baseSpec: SynthSpec = {
  seed: 42,
  durationSec: 3,
  bpm: 120,
  rootMidi: 52,
  scale: 'minor',
  lead: 'saw',
  bass: 'sine',
  drums: 'four',
  density: 0.6,
  leadOctave: 1,
  pad: 0.8,
};

describe('WAV', () => {
  it('заголовок валиден, длительность считается из данных', () => {
    const pcm = new Int16Array(SAMPLE_RATE * 2).map((_, i) => Math.round(Math.sin(i / 20) * 10000));
    const wav = encodeWav(pcm, SAMPLE_RATE, 1);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
    const info = readWavInfo(wav);
    expect(info).toMatchObject({ sampleRate: SAMPLE_RATE, channels: 1, bitsPerSample: 16 });
    expect(info.dataBytes).toBe(pcm.length * 2);
    expect(info.durationSec).toBeCloseTo(2, 5);
    expect(wav.readInt16LE(44 + 2 * 100)).toBe(pcm[100]);
  });

  it('stereo: длительность учитывает каналы', () => {
    const wav = encodeWav(new Int16Array(44_100 * 2), 44_100, 2);
    expect(readWavInfo(wav).durationSec).toBeCloseTo(1, 5);
  });

  it('не-WAV отвергается', () => {
    expect(() =>
      readWavInfo(Buffer.from('not a wav file at all, definitely not.......')),
    ).toThrow();
  });
});

describe('синтезатор', () => {
  it('длина соответствует длительности, амплитуда в допустимых пределах и сигнал не пустой', () => {
    const pcm = synthTrack(baseSpec);
    expect(pcm.length).toBe(3 * SAMPLE_RATE);
    const peak = pcm.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(20_000);
    expect(peak).toBeLessThanOrEqual(32_767);
    expect(pcm[0]).toBe(0); // плавное начало
  });

  it('детерминирован: одинаковая спецификация - одинаковый звук', () => {
    const a = synthTrack(baseSpec);
    const b = synthTrack(baseSpec);
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
  });

  it('разные тональность, лад, темп и зерно дают разный звук', () => {
    const base = Buffer.from(synthTrack(baseSpec).buffer);
    const variants: Array<Partial<SynthSpec>> = [
      { rootMidi: 57 },
      { scale: 'major' },
      { bpm: 90 },
      { seed: 43 },
      { lead: 'sine', drums: 'none' },
    ];
    for (const change of variants) {
      const other = Buffer.from(synthTrack({ ...baseSpec, ...change }).buffer);
      expect(other.equals(base), JSON.stringify(change)).toBe(false);
    }
  });
});

describe('MP3', () => {
  it('энкодер выдаёт валидный MP3 128 kbps нужной длительности', () => {
    const pcm = synthTrack({ ...baseSpec, durationSec: 5 });
    const mp3 = encodeMp3(pcm, SAMPLE_RATE, 128);
    expect(looksLikeMp3(mp3)).toBe(true);
    // CBR 128 kbps = 16000 байт/с: размер ≈ длительность * 16000 (допуск на заголовки и кадры)
    expect(mp3.length / 16_000).toBeGreaterThan(4.8);
    expect(mp3.length / 16_000).toBeLessThan(5.3);
    // заголовок кадра: MPEG-1 Layer III (0xFFFB/0xFFFA)
    expect(mp3[0]).toBe(0xff);
    expect((mp3[1]! & 0xfe) >> 1).toBe(0x7d);
    // индекс битрейта 128 kbps для MPEG-1 Layer III = 9
    expect(mp3[2]! >> 4).toBe(9);
  });

  it('looksLikeMp3 отвергает мусор', () => {
    expect(looksLikeMp3(Buffer.from('RIFF....WAVE'))).toBe(false);
    expect(looksLikeMp3(Buffer.alloc(2))).toBe(false);
  });
});

describe('демо-каталог', () => {
  const catalog = buildDemoCatalog();
  const albums = catalog.flatMap((a) => a.albums);
  const tracks = albums.flatMap((a) => a.tracks);

  it('размеры: 12 артистов, 16 альбомов, 60 треков', () => {
    expect(demoTotals(catalog)).toEqual({ artists: 12, albums: 16, tracks: 60 });
  });

  it('идентификаторы, ключи и slug уникальны и безопасны для хранилища', () => {
    const unique = (values: string[]) => new Set(values).size === values.length;
    expect(unique(catalog.map((a) => a.externalId))).toBe(true);
    expect(unique(catalog.map((a) => a.slug))).toBe(true);
    expect(unique(albums.map((a) => a.externalId))).toBe(true);
    expect(unique(albums.map((a) => a.coverKey))).toBe(true);
    expect(unique(tracks.map((t) => t.externalId))).toBe(true);
    expect(unique(tracks.map((t) => t.audioKey))).toBe(true);
    for (const key of [...albums.map((a) => a.coverKey), ...tracks.map((t) => t.audioKey)]) {
      expect(key).toMatch(/^demo\/[a-z0-9][a-z0-9.-]*$/);
    }
  });

  it('длительность 30-60 с, лицензия CC0 (demo), гости - существующие артисты', () => {
    const slugs = new Set(catalog.map((a) => a.slug));
    for (const t of tracks) {
      expect(t.durationSec).toBeGreaterThanOrEqual(30);
      expect(t.durationSec).toBeLessThanOrEqual(60);
      expect(t.license).toBe('CC0 (demo)');
      expect(t.spec.durationSec).toBe(t.durationSec);
      for (const feat of t.featArtistSlugs) expect(slugs.has(feat)).toBe(true);
    }
  });

  it('есть русские и английские названия и разные жанры', () => {
    expect(tracks.some((t) => /[а-яё]/i.test(t.title))).toBe(true);
    expect(tracks.some((t) => /^[\x20-\x7e]+$/.test(t.title))).toBe(true);
    expect(new Set(catalog.flatMap((a) => a.genres)).size).toBeGreaterThanOrEqual(10);
  });

  it('треки различаются параметрами звучания', () => {
    const fingerprints = tracks.map(
      (t) => `${t.spec.bpm}/${t.spec.rootMidi}/${t.spec.scale}/${t.spec.lead}/${t.spec.seed}`,
    );
    expect(new Set(fingerprints).size).toBe(tracks.length);
    expect(new Set(tracks.map((t) => t.spec.scale)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(tracks.map((t) => t.spec.drums)).size).toBeGreaterThanOrEqual(5);
  });

  it('первый трек рендерится в MP3 нужной длительности', () => {
    const track = tracks[0]!;
    const mp3 = encodeMp3(synthTrack(track.spec), SAMPLE_RATE, 128);
    expect(looksLikeMp3(mp3)).toBe(true);
    expect(mp3.length / 16_000).toBeGreaterThan(track.durationSec - 0.3);
    expect(mp3.length / 16_000).toBeLessThan(track.durationSec + 0.4);
  });
});

describe('SVG-обложка', () => {
  it('экранирует спецсимволы и не содержит скриптов', () => {
    const svg = renderCoverSvg({ title: 'Smoke & <Velvet> "Q"', artist: 'A&B', hue: 200 });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('Smoke &amp; &lt;Velvet&gt; &quot;Q&quot;');
    expect(svg).not.toMatch(/<script|onload|href=/i);
  });

  it('детерминирована и переносит длинное название', () => {
    const options = { title: 'Новый Орлеан, 3 утра', artist: 'Blue Quarter', hue: 10 };
    expect(renderCoverSvg(options)).toBe(renderCoverSvg(options));
    expect(
      wrapTitle('Очень длинное название альбома которое не помещается', 14, 3).length,
    ).toBeLessThanOrEqual(3);
  });
});
