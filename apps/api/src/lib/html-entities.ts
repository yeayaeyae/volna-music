const NAMED: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
  laquo: '«',
  raquo: '»',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
};

/** Декодирует HTML-сущности (&amp; &quot; &#39; &#x27; ...) в названиях из внешних API. */
export function decodeHtmlEntities(value: string): string {
  let out = value;
  // до 2 проходов: «&amp;amp;» (двойное кодирование) тоже сводится к «&»
  for (let i = 0; i < 2 && out.includes('&'); i++) {
    const next = out.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (m, dec, hex, name) => {
      if (name) return NAMED[name.toLowerCase()] ?? m;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}
