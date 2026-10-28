/**
 * Демо-тексты для караоке: короткие оригинальные тексты (без цитат реальных песен).
 * Таймкоды считаются по длительности трека (`buildDemoLrc`), поэтому всегда укладываются в трек.
 * Пустая строка в массиве - пауза между куплетами. `words: true` - пословная разметка (Enhanced LRC).
 */

export interface DemoLyricsDef {
  language: 'ru' | 'en';
  words: boolean;
  lines: string[];
}

/** Ключ: `<slug артиста>/<название трека>` (см. catalog-data.ts). */
export const DEMO_LYRICS: Record<string, DemoLyricsDef> = {
  'severnyj-veter/Ледяной берег': {
    language: 'ru',
    words: true,
    lines: [
      'Ветер несёт над водой холодный свет',
      'Берег уснул, и следов на нём нет',
      'Я иду туда, где кончается лёд',
      'Кто-то ждёт меня, кто-то ещё поёт',
      '',
      'Гаснут огни на далёкой косе',
      'Мы вернёмся домой, как все',
      'Ледяной берег, тихий прибой',
      'Мы с тобой, и мы с тобой',
    ],
  },
  'severnyj-veter/Дорога на север': {
    language: 'ru',
    words: false,
    lines: [
      'Дорога на север ведёт сквозь туман',
      'В кармане ни карты, ни планов, ни тайн',
      'Колёса считают столбы и мосты',
      'А впереди только снег и мечты',
      '',
      'Не спрашивай, где мы окажемся вдруг',
      'Мотор нас везёт, и спокоен он, друг',
      'Дорога на север, вперёд и вперёд',
      'Там утро нас ждёт',
    ],
  },
  'neon-harbor/Midnight Circuits': {
    language: 'en',
    words: true,
    lines: [
      'City lights are humming low',
      'Wires dream in violet glow',
      'I follow the line to the edge of the night',
      'Where the circuits hold on tight',
      '',
      'Static turns to melody',
      'Neon waves are calling me',
      'Midnight circuits, take me home',
      'Never leave me here alone',
    ],
  },
  'neon-harbor/Chrome Rain': {
    language: 'en',
    words: false,
    lines: [
      'Chrome rain falls on the empty street',
      'Every drop keeps a different beat',
      'Windows shimmer in the pale blue haze',
      'We are drifting through the neon maze',
      '',
      'Hold the silence a little more',
      'Let the rain write what we saw before',
      'Chrome rain, wash the night away',
      'Until the sky turns grey',
    ],
  },
  'paper-lanterns/Small Towns': {
    language: 'en',
    words: true,
    lines: [
      'Small towns sleep with the windows wide',
      'Bicycles lean on the old brick side',
      'Everybody knows your name',
      'And nothing ever stays the same',
      '',
      'We sing along to the radio',
      'Summer slow and the river low',
      'Small towns, small towns, keep me near',
      'Light a lantern, I am here',
    ],
  },
  'paper-lanterns/Porch Light': {
    language: 'en',
    words: false,
    lines: [
      'Leave the porch light on for me',
      'I am walking home by the old oak tree',
      'Moths are dancing round the glow',
      'Tell me everything you know',
      '',
      'Kettle sings and the evening hums',
      'Somewhere far a faint drum drums',
      'Porch light burning, steady and kind',
      'Showing me what I left behind',
    ],
  },
  'mariya-lesnaya/Берёзовый сок': {
    language: 'ru',
    words: true,
    lines: [
      'Весной в берёзовой роще тихо',
      'Капает сок, как время, по капле',
      'Корзины полны, и смеётся лето',
      'Что ещё спит, но уже заметно',
      '',
      'Пей, пока вечер тёплый и ясный',
      'Белые стволы смотрят прекрасно',
      'Берёзовый сок, берёзовый свет',
      'Лучше его в целом мире нет',
    ],
  },
  'mariya-lesnaya/Ярмарка': {
    language: 'ru',
    words: false,
    lines: [
      'На ярмарке шум и гул',
      'Пряники, ленты, звон',
      'Скрипач на ходу уснул',
      'Ему снится весёлый сон',
      '',
      'Кружатся платки и круги',
      'Не считай, сколько дней прошло',
      'Ярмарка, ярмарка, догони',
      'Пока ещё светло',
    ],
  },
  'kolibri-beats/Street Poetry': {
    language: 'en',
    words: true,
    lines: [
      'Concrete page and a streetlight pen',
      'I write the city again and again',
      'Every corner has a rhyme',
      'Counting seconds, counting time',
      '',
      'Boom and bap in my morning stride',
      'Nothing to prove and nothing to hide',
      'Street poetry on the midnight bus',
      'The city sings and it sings for us',
    ],
  },
  'blue-quarter/Blue Hour': {
    language: 'en',
    words: false,
    lines: [
      'The blue hour settles on the avenue',
      'Smoke curls slowly out of view',
      'A single trumpet starts to play',
      'Softly closing out the day',
      '',
      'Brush on drums and a velvet chair',
      'Time is moving everywhere',
      'Blue hour, hold me in your song',
      'Just a little bit longer',
    ],
  },
  'velvet-room/Золотой час': {
    language: 'ru',
    words: true,
    lines: [
      'Золотой час на пустом балконе',
      'Тёплый свет на твоей ладони',
      'Город замер, не спешит',
      'Только ветер за окном шуршит',
      '',
      'Останься ещё на одну мелодию',
      'Пусть закат расскажет, что мы не одни',
      'Золотой час, не уходи',
      'Свет на коже, свет внутри',
    ],
  },
  'lunnyj-svet/Тихая вода': {
    language: 'ru',
    words: false,
    lines: [
      'Тихая вода держит небо на ладони',
      'Звёзды плывут, как лодки без вёсел',
      'Дыши глубже, слушай, как тает дымка',
      'Всё, что было громким, стало тише',
      '',
      'Лунный свет касается воды',
      'Круги расходятся и тихо исчезают',
      'Тихая вода, тихая вода',
      'Я останусь здесь, пока горит звезда',
    ],
  },
};

const INTRO_SEC = 2.5;
const OUTRO_SEC = 2;
const PAUSE_WEIGHT = 4;

function stamp(sec: number, open: string, close: string): string {
  const total = Math.max(0, Math.round(sec * 100));
  const cs = total % 100;
  const s = Math.floor(total / 100) % 60;
  const m = Math.floor(total / 6000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${open}${p(m)}:${p(s)}.${p(cs)}${close}`;
}

/**
 * Строит LRC-текст: строки распределяются по длительности трека пропорционально длине,
 * последняя пауза закрывает последнюю строку. Для `words` добавляются метки слов `<mm:ss.xx>`.
 */
export function buildDemoLrc(
  def: DemoLyricsDef,
  title: string,
  artist: string,
  durationSec: number,
): string {
  const usable = Math.max(10, durationSec - INTRO_SEC - OUTRO_SEC);
  const weights = def.lines.map((l) => (l === '' ? PAUSE_WEIGHT : l.length + 8));
  const total = weights.reduce((a, b) => a + b, 0);
  const out = [
    `[ti:${title}]`,
    `[ar:${artist}]`,
    `[length:${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, '0')}]`,
  ];

  let t = INTRO_SEC;
  def.lines.forEach((line, i) => {
    const span = (weights[i]! / total) * usable;
    if (line === '') {
      out.push(`${stamp(t, '[', ']')}`);
    } else if (def.words) {
      const words = line.split(' ');
      const chars = words.reduce((a, w) => a + w.length + 1, 0);
      // слова занимают 90% строки, остальное - пауза перед следующей
      let wt = t;
      const marks = words.map((w) => {
        const mark = `${stamp(wt, '<', '>')}${w}`;
        wt += ((w.length + 1) / chars) * span * 0.9;
        return mark;
      });
      out.push(`${stamp(t, '[', ']')}${marks.join(' ')}`);
    } else {
      out.push(`${stamp(t, '[', ']')}${line}`);
    }
    t += span;
  });
  out.push(stamp(Math.min(t, durationSec - 0.5), '[', ']'));
  return out.join('\n');
}
