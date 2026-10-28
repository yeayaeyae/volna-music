import {
  mulberry32,
  seedFromString,
  type DrumPattern,
  type ScaleName,
  type SynthSpec,
  type WaveName,
} from './synth.js';
import { DEMO_LYRICS, buildDemoLrc } from './lyrics-data.js';

/**
 * Демо-каталог: вымышленные артисты, альбомы и треки (ни совпадений с реальными исполнителями, ни чужого аудио).
 * Все идентификаторы стабильны: повторный запуск сида обновляет те же записи (source='local', external_id='demo-…').
 */

export const DEMO_LICENSE = 'CC0 (demo)';
export const DEMO_ATTRIBUTION_SUFFIX = 'Демо-контент Volna, синтезирован программно, CC0.';

interface StyleProfile {
  scales: ScaleName[];
  bpm: [number, number];
  lead: WaveName[];
  bass: WaveName;
  drums: DrumPattern;
  density: number;
  leadOctave: number;
  pad: number;
}

/** Звуковой «почерк» жанра: по нему задаются лад, темп, тембры и ритм. */
const STYLES: Record<string, StyleProfile> = {
  rock: {
    scales: ['minor', 'mixolydian'],
    bpm: [118, 142],
    lead: ['square', 'saw'],
    bass: 'saw',
    drums: 'rock',
    density: 0.55,
    leadOctave: 1,
    pad: 0.6,
  },
  electronic: {
    scales: ['minor', 'phrygian'],
    bpm: [120, 132],
    lead: ['saw', 'square'],
    bass: 'square',
    drums: 'four',
    density: 0.6,
    leadOctave: 1,
    pad: 0.7,
  },
  ambient: {
    scales: ['pentatonic', 'major'],
    bpm: [60, 76],
    lead: ['sine'],
    bass: 'sine',
    drums: 'none',
    density: 0.25,
    leadOctave: 1,
    pad: 1.4,
  },
  indie: {
    scales: ['major', 'pentatonic'],
    bpm: [100, 120],
    lead: ['triangle'],
    bass: 'triangle',
    drums: 'soft',
    density: 0.5,
    leadOctave: 1,
    pad: 0.8,
  },
  folk: {
    scales: ['dorian', 'pentatonic'],
    bpm: [90, 112],
    lead: ['triangle'],
    bass: 'sine',
    drums: 'soft',
    density: 0.5,
    leadOctave: 1,
    pad: 0.8,
  },
  'hip-hop': {
    scales: ['minor', 'pentatonic'],
    bpm: [84, 94],
    lead: ['saw'],
    bass: 'sine',
    drums: 'hiphop',
    density: 0.45,
    leadOctave: 1,
    pad: 0.5,
  },
  jazz: {
    scales: ['dorian', 'mixolydian'],
    bpm: [110, 150],
    lead: ['triangle'],
    bass: 'sine',
    drums: 'soft',
    density: 0.65,
    leadOctave: 1,
    pad: 0.8,
  },
  classical: {
    scales: ['major', 'minor'],
    bpm: [72, 96],
    lead: ['sine'],
    bass: 'sine',
    drums: 'none',
    density: 0.6,
    leadOctave: 1,
    pad: 1.1,
  },
  metal: {
    scales: ['phrygian', 'minor'],
    bpm: [140, 168],
    lead: ['square', 'saw'],
    bass: 'saw',
    drums: 'metal',
    density: 0.7,
    leadOctave: 1,
    pad: 0.4,
  },
  lounge: {
    scales: ['dorian', 'minor'],
    bpm: [90, 104],
    lead: ['sine', 'triangle'],
    bass: 'sine',
    drums: 'soft',
    density: 0.4,
    leadOctave: 1,
    pad: 1.0,
  },
  reggae: {
    scales: ['major', 'mixolydian'],
    bpm: [74, 84],
    lead: ['triangle'],
    bass: 'sine',
    drums: 'reggae',
    density: 0.45,
    leadOctave: 1,
    pad: 0.7,
  },
  latin: {
    scales: ['minor', 'dorian'],
    bpm: [98, 112],
    lead: ['triangle', 'saw'],
    bass: 'sine',
    drums: 'latin',
    density: 0.6,
    leadOctave: 1,
    pad: 0.7,
  },
};

interface TrackDef {
  title: string;
  /** ключ артиста, участвующего как feat */
  feat?: string;
}

interface AlbumDef {
  slug: string;
  title: string;
  type?: 'album' | 'single' | 'ep';
  releaseDate: string;
  tracks: TrackDef[];
}

interface ArtistDef {
  slug: string;
  name: string;
  bio: string;
  /** жанры (slug из сида genres); первый определяет звучание */
  genres: string[];
  albums: AlbumDef[];
}

const ARTISTS: ArtistDef[] = [
  {
    slug: 'severnyj-veter',
    name: 'Северный Ветер',
    bio: 'Вымышленная рок-группа из демо-каталога Volna: гитары, холодный ветер и длинные дороги.',
    genres: ['rock'],
    albums: [
      {
        slug: 'ledyanoj-bereg',
        title: 'Ледяной берег',
        releaseDate: '2024-03-15',
        tracks: [
          { title: 'Ледяной берег' },
          { title: 'Пять минут до рассвета' },
          { title: 'Дорога на север' },
          { title: 'Холодный огонь' },
        ],
      },
      {
        slug: 'elektrichka-v-nikuda',
        title: 'Электричка в никуда',
        releaseDate: '2025-09-01',
        tracks: [
          { title: 'Последний вагон' },
          { title: 'Пустые платформы' },
          { title: 'Станция Тишина' },
          { title: 'Свет в окне' },
        ],
      },
    ],
  },
  {
    slug: 'neon-harbor',
    name: 'Neon Harbor',
    bio: 'Fictional synthwave duo from the Volna demo catalog: night drives and chrome skylines.',
    genres: ['electronic'],
    albums: [
      {
        slug: 'midnight-circuits',
        title: 'Midnight Circuits',
        releaseDate: '2024-06-21',
        tracks: [
          { title: 'Midnight Circuits' },
          { title: 'Chrome Rain' },
          { title: 'Afterglow Drive' },
          { title: 'Signal Lost' },
        ],
      },
      {
        slug: 'pulse-theory',
        title: 'Pulse Theory',
        releaseDate: '2026-02-14',
        tracks: [
          { title: 'Pulse Theory' },
          { title: 'Glass City' },
          { title: 'Low Orbit', feat: 'lunnyj-svet' },
          { title: 'Static Bloom' },
        ],
      },
    ],
  },
  {
    slug: 'lunnyj-svet',
    name: 'Лунный Свет',
    bio: 'Вымышленный эмбиент-проект: медленные пады и тишина между нотами.',
    genres: ['ambient'],
    albums: [
      {
        slug: 'tihaya-voda',
        title: 'Тихая вода',
        releaseDate: '2023-11-05',
        tracks: [
          { title: 'Тихая вода' },
          { title: 'Туман над озером' },
          { title: 'Полночный сад' },
          { title: 'Звёздная пыль' },
        ],
      },
    ],
  },
  {
    slug: 'paper-lanterns',
    name: 'Paper Lanterns',
    bio: 'Fictional indie-pop band: bright guitars and small-town stories.',
    genres: ['indie', 'pop'],
    albums: [
      {
        slug: 'small-towns',
        title: 'Small Towns',
        releaseDate: '2024-04-12',
        tracks: [{ title: 'Small Towns' }, { title: 'Porch Light' }, { title: 'Paper Planes' }],
      },
      {
        slug: 'second-summer',
        title: 'Second Summer',
        releaseDate: '2025-07-18',
        tracks: [
          { title: 'Second Summer' },
          { title: 'Sunburnt' },
          { title: 'Bicycle Song' },
          { title: 'Last Day of August' },
        ],
      },
    ],
  },
  {
    slug: 'mariya-lesnaya',
    name: 'Мария Лесная',
    bio: 'Вымышленная фолк-исполнительница: берёзовые рощи, ярмарки и колыбельные.',
    genres: ['folk'],
    albums: [
      {
        slug: 'berezovyj-sok',
        title: 'Берёзовый сок',
        releaseDate: '2023-05-20',
        tracks: [
          { title: 'Берёзовый сок' },
          { title: 'Колыбельная для ветра' },
          { title: 'Над рекой туман' },
          { title: 'Ярмарка' },
        ],
      },
    ],
  },
  {
    slug: 'kolibri-beats',
    name: 'Kolibri Beats',
    bio: 'Fictional hip-hop producer: boom-bap drums and night-city loops.',
    genres: ['hip-hop'],
    albums: [
      {
        slug: 'street-poetry',
        title: 'Street Poetry',
        releaseDate: '2025-01-30',
        tracks: [
          { title: 'Street Poetry' },
          { title: 'Ночной маршрут' },
          { title: 'Mic Check', feat: 'neon-harbor' },
          { title: 'Bounce' },
        ],
      },
    ],
  },
  {
    slug: 'blue-quarter',
    name: 'Blue Quarter',
    bio: 'Fictional jazz quartet: smoky clubs, soft swing and late trains.',
    genres: ['jazz'],
    albums: [
      {
        slug: 'smoke-and-velvet',
        title: 'Smoke & Velvet',
        releaseDate: '2023-09-09',
        tracks: [
          { title: 'Smoke & Velvet' },
          { title: 'Blue Hour' },
          { title: 'Take the Late Train' },
          { title: 'Quarter Note Blues' },
        ],
      },
      {
        slug: 'novyj-orlean-3-utra',
        title: 'Новый Орлеан, 3 утра',
        releaseDate: '2025-03-03',
        tracks: [
          { title: 'Новый Орлеан, 3 утра' },
          { title: 'Ленивый вторник' },
          { title: 'Midnight Swing' },
          { title: 'Cafe Tabac' },
        ],
      },
    ],
  },
  {
    slug: 'orkestr-rassvet',
    name: 'Оркестр «Рассвет»',
    bio: 'Вымышленный камерный оркестр: мини-сюита о временах года для демо-каталога.',
    genres: ['classical', 'soundtrack'],
    albums: [
      {
        slug: 'vremena-goda-demo',
        title: 'Времена года (демо)',
        releaseDate: '2024-12-01',
        tracks: [{ title: 'Весна' }, { title: 'Лето' }, { title: 'Осень' }, { title: 'Зима' }],
      },
    ],
  },
  {
    slug: 'iron-tide',
    name: 'Iron Tide',
    bio: 'Fictional metal band: heavy riffs and stormy harbors.',
    genres: ['metal', 'rock'],
    albums: [
      {
        slug: 'black-harbor',
        title: 'Black Harbor',
        releaseDate: '2024-10-31',
        tracks: [
          { title: 'Black Harbor' },
          { title: 'Rust and Thunder' },
          { title: 'Anchor of Ash' },
        ],
      },
    ],
  },
  {
    slug: 'velvet-room',
    name: 'Velvet Room',
    bio: 'Fictional lounge and R&B project: slow tempos and warm pads.',
    genres: ['lounge', 'rnb'],
    albums: [
      {
        slug: 'after-hours',
        title: 'After Hours',
        releaseDate: '2025-11-14',
        tracks: [
          { title: 'After Hours' },
          { title: 'Slow Dance' },
          { title: 'Золотой час' },
          { title: 'Neon Silk', feat: 'neon-harbor' },
        ],
      },
    ],
  },
  {
    slug: 'solar-roots',
    name: 'Solar Roots',
    bio: 'Fictional reggae band: sunny offbeats and palm shade.',
    genres: ['reggae'],
    albums: [
      {
        slug: 'island-time',
        title: 'Island Time',
        releaseDate: '2024-08-08',
        tracks: [{ title: 'Island Time' }, { title: 'Sunrise Riddim' }, { title: 'Palm Shade' }],
      },
    ],
  },
  {
    slug: 'casa-brisa',
    name: 'Casa Brisa',
    bio: 'Fictional latin ensemble: summer nights, slow fire and beach rhythms.',
    genres: ['latin'],
    albums: [
      {
        slug: 'noches-de-verano',
        title: 'Noches de Verano',
        releaseDate: '2025-06-06',
        tracks: [
          { title: 'Noches de Verano' },
          { title: 'Fuego Lento' },
          { title: 'Ritmo de la Playa' },
        ],
      },
    ],
  },
];

export interface DemoTrack {
  externalId: string;
  title: string;
  trackNumber: number;
  durationSec: number;
  audioKey: string;
  license: string;
  attribution: string;
  /** slug артистов-гостей */
  featArtistSlugs: string[];
  genres: string[];
  playCount: number;
  publishedAt: string;
  /** для личных треков (extra.ts) spec не используется: аудио берётся из audioFile */
  spec: SynthSpec;
  /** готовый файл вместо синтеза (личные треки владельца) */
  audioFile?: string;
  /** синхронизированный текст (LRC) для караоке; есть не у всех треков */
  lyrics?: { raw: string; language: string; words: boolean };
}

export interface DemoAlbum {
  externalId: string;
  slug: string;
  title: string;
  type: 'album' | 'single' | 'ep';
  releaseDate: string;
  coverKey: string;
  hue: number;
  /** готовая обложка вместо SVG-генерации (встроенная в mp3) */
  cover?: { bytes: Buffer; contentType: string };
  tracks: DemoTrack[];
}

export interface DemoArtist {
  externalId: string;
  slug: string;
  name: string;
  bio: string;
  genres: string[];
  albums: DemoAlbum[];
}

const pad = (n: number, width: number) => String(n).padStart(width, '0');

/** Собирает полный демо-каталог: ключи файлов, внешние id, параметры синтеза. Результат детерминирован. */
export function buildDemoCatalog(): DemoArtist[] {
  let albumIndex = 0;
  let trackIndex = 0;

  return ARTISTS.map((artist, artistIdx) => {
    const style = STYLES[artist.genres[0] ?? 'indie'] ?? STYLES.indie!;
    const albums = artist.albums.map((album): DemoAlbum => {
      albumIndex += 1;
      const albumSeed = seedFromString(`${artist.slug}/${album.slug}`);
      const tracks = album.tracks.map((track, i): DemoTrack => {
        trackIndex += 1;
        const seed = seedFromString(`${artist.slug}/${album.slug}/${track.title}`);
        const rnd = mulberry32(seed);
        const durationSec = 30 + (seed % 19);
        const [bpmMin, bpmMax] = style.bpm;
        const spec: SynthSpec = {
          seed,
          durationSec,
          bpm: bpmMin + Math.floor(rnd() * (bpmMax - bpmMin + 1)),
          rootMidi: 48 + Math.floor(rnd() * 12),
          scale: style.scales[Math.floor(rnd() * style.scales.length)] ?? 'minor',
          lead: style.lead[Math.floor(rnd() * style.lead.length)] ?? 'sine',
          bass: style.bass,
          drums: style.drums,
          density: style.density,
          leadOctave: style.leadOctave,
          pad: style.pad,
        };
        const externalId = `demo-t${pad(trackIndex, 3)}`;
        const featSlug = track.feat;
        const lyricsDef = DEMO_LYRICS[`${artist.slug}/${track.title}`];
        return {
          externalId,
          title: track.title,
          trackNumber: i + 1,
          durationSec,
          audioKey: `demo/${externalId}.mp3`,
          license: DEMO_LICENSE,
          attribution: `${artist.name} — ${track.title}. ${DEMO_ATTRIBUTION_SUFFIX}`,
          featArtistSlugs: featSlug ? [featSlug] : [],
          genres: artist.genres,
          // стабильная «популярность» для сортировки в каталоге
          playCount: Math.floor(mulberry32(seed ^ 0x9e3779b9)() * 5000),
          publishedAt: `${album.releaseDate}T10:00:00.000Z`,
          spec,
          ...(lyricsDef
            ? {
                lyrics: {
                  raw: buildDemoLrc(lyricsDef, track.title, artist.name, durationSec),
                  language: lyricsDef.language,
                  words: lyricsDef.words,
                },
              }
            : {}),
        };
      });
      return {
        externalId: `demo-a${pad(albumIndex, 2)}`,
        slug: album.slug,
        title: album.title,
        type: album.type ?? 'album',
        releaseDate: album.releaseDate,
        coverKey: `demo/${album.slug}.svg`,
        hue: albumSeed % 360,
        tracks,
      };
    });
    return {
      externalId: `demo-r${pad(artistIdx + 1, 2)}`,
      slug: artist.slug,
      name: artist.name,
      bio: artist.bio,
      genres: artist.genres,
      albums,
    };
  });
}

export function demoTotals(catalog: DemoArtist[] = buildDemoCatalog()) {
  const albums = catalog.flatMap((a) => a.albums);
  return {
    artists: catalog.length,
    albums: albums.length,
    tracks: albums.reduce((sum, a) => sum + a.tracks.length, 0),
  };
}
