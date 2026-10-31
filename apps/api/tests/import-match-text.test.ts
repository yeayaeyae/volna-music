import { describe, expect, it } from 'vitest';
import {
  MATCH_THRESHOLDS,
  artistForms,
  classifyScore,
  cleanTitleForSearch,
  latinForm,
  levenshtein,
  normalizeForMatch,
  primaryArtistName,
  scoreCandidate,
  similarity,
  similarityAny,
} from '../src/lib/match-text.js';

/** Нормализация и оценка похожести для подбора треков: чистые функции. */

describe('normalizeForMatch', () => {
  it.each([
    ['Ёлка', 'елка'],
    ['Песня (Remix)', 'песня'],
    ['Song [Live at Wembley]', 'song'],
    ['Song (feat. Guest)', 'song'],
    ['Song feat. Guest', 'song'],
    ['Song ft. Guest', 'song'],
    ['Song - Remastered 2011', 'song'],
    ['Song - Radio Edit', 'song'],
    ['Song - Live at Wembley', 'song'],
    ['  Ёж   &  Ёжик!  ', 'еж and ежик'],
    ['Beyoncé', 'beyonce'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeForMatch(input)).toBe(expected);
  });

  it('если после очистки пусто, возвращает базовую форму', () => {
    expect(normalizeForMatch('(Intro)')).toBe('intro');
  });

  it('тире без пометки версии остаётся частью названия', () => {
    expect(normalizeForMatch('Part 1 - The Beginning')).toBe('part 1 the beginning');
  });
});

describe('транслит и похожесть', () => {
  it('latinForm сводит кириллицу и латиницу к общему виду', () => {
    expect(latinForm(normalizeForMatch('Земфира'))).toBe(latinForm(normalizeForMatch('Zemfira')));
    expect(latinForm(normalizeForMatch('Нирвана'))).toBe(latinForm(normalizeForMatch('Nirvana')));
    expect(latinForm(normalizeForMatch('Ленинград'))).toBe(
      latinForm(normalizeForMatch('Leningrad')),
    );
  });

  it('levenshtein', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('', 'abc')).toBe(3);
    expect(levenshtein('абв', 'абв')).toBe(0);
  });

  it('similarity: равенство, опечатка, перестановка слов', () => {
    expect(similarity('abc', 'abc')).toBe(1);
    expect(similarity('', 'abc')).toBe(0);
    expect(similarity('nirvana', 'nirvanna')).toBeGreaterThan(0.85);
    expect(similarity('big black car', 'car big black')).toBe(1);
    expect(similarity('abc', 'xyz')).toBe(0);
  });

  it('subset: слова одной строки входят в другую (только для артистов)', () => {
    expect(similarity('leningrad', 'leningrad group', false)).toBeLessThan(0.85);
    expect(similarity('leningrad', 'leningrad group', true)).toBeGreaterThanOrEqual(0.85);
  });

  it('similarityAny сравнивает через транслит в обе стороны', () => {
    expect(similarityAny('нирвана', 'nirvana')).toBe(1);
    expect(similarityAny('nirvana', 'нирвана')).toBe(1);
  });
});

describe('artistForms / primaryArtistName / cleanTitleForSearch', () => {
  it('разбивает список артистов', () => {
    expect(artistForms('A feat. B')).toEqual(expect.arrayContaining(['a', 'b']));
    expect(artistForms('A, B & C')).toEqual(expect.arrayContaining(['a', 'b', 'c']));
    expect(artistForms('Сплин и Земфира')).toEqual(expect.arrayContaining(['сплин', 'земфира']));
    expect(artistForms('Simon & Garfunkel')).toContain('simon and garfunkel');
  });

  it('primaryArtistName', () => {
    expect(primaryArtistName('Artist A feat. B')).toBe('Artist A');
    expect(primaryArtistName('Artist A, Artist B')).toBe('Artist A');
    expect(primaryArtistName('Solo')).toBe('Solo');
  });

  it('cleanTitleForSearch сохраняет регистр и ё', () => {
    expect(cleanTitleForSearch('Ёлочка (Remix) feat. X')).toBe('Ёлочка');
    expect(cleanTitleForSearch('(Intro)')).toBe('(Intro)');
  });
});

describe('scoreCandidate / classifyScore', () => {
  const classify = (
    item: { artist: string; title: string },
    cand: { title: string; artists: string[] },
  ) => classifyScore(scoreCandidate(item, cand));

  it('matched: те же артист и название с оформлением и транслитом', () => {
    expect(
      classify({ artist: 'Земфира', title: 'Хочешь?' }, { title: 'Хочешь', artists: ['Земфира'] }),
    ).toBe('matched');
    expect(
      classify(
        { artist: 'Nirvana', title: 'Smells Like Teen Spirit (Remastered)' },
        { title: 'Smells Like Teen Spirit', artists: ['Nirvana'] },
      ),
    ).toBe('matched');
    expect(
      classify(
        { artist: 'Нирвана', title: 'Come as you are' },
        { title: 'Come As You Are', artists: ['Nirvana'] },
      ),
    ).toBe('matched');
    expect(
      classify(
        { artist: 'Artist A feat. Guest', title: 'Song' },
        { title: 'Song', artists: ['Artist A', 'Guest'] },
      ),
    ).toBe('matched');
  });

  it('ambiguous: артист похож, название чуть иное', () => {
    expect(
      classify(
        { artist: 'Земфира', title: 'Хочешь' },
        { title: 'Хочешь ли', artists: ['Земфира'] },
      ),
    ).toBe('ambiguous');
  });

  it('missing: другой артист или другое название', () => {
    expect(
      classify(
        { artist: 'Кино', title: 'Группа крови' },
        { title: 'Группа крови', artists: ['Другая группа'] },
      ),
    ).toBe('missing');
    expect(
      classify(
        { artist: 'Кино', title: 'Группа крови' },
        { title: 'Звезда по имени Солнце', artists: ['Кино'] },
      ),
    ).toBe('missing');
  });

  it('score - взвешенная сумма и лежит в 0..1', () => {
    const s = scoreCandidate({ artist: 'A', title: 'T' }, { title: 'T', artists: ['A'] });
    expect(s.score).toBeCloseTo(MATCH_THRESHOLDS.titleWeight + MATCH_THRESHOLDS.artistWeight);
    expect(
      scoreCandidate({ artist: 'Q', title: 'W' }, { title: 'Z', artists: ['X'] }).score,
    ).toBeLessThan(0.3);
  });
});
