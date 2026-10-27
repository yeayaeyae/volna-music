const MAP: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

const HAS_CYRILLIC = /[Ѐ-ӿ]/;

/**
 * Упрощённая транслитерация кириллицы в латиницу для поиска («нирвана» -> «nirvana»).
 * Возвращает null, если в строке нет кириллицы. Обратное направление не поддерживается.
 */
export function transliterateCyrillic(text: string): string | null {
  if (!HAS_CYRILLIC.test(text)) return null;
  let out = '';
  for (const ch of text.toLowerCase()) out += MAP[ch] ?? ch;
  return out;
}
