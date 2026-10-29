/** Ссылка на текст CC-лицензии по короткому коду («CC BY-SA 3.0»); null, если код не распознан. */
export function licenseUrl(code: string | undefined): string | null {
  if (!code) return null;
  const c = code.trim().toUpperCase();
  if (/^CC0(\s+1\.0)?$/.test(c)) return 'https://creativecommons.org/publicdomain/zero/1.0/';
  const m = /^CC\s+(BY(?:-(?:NC|SA|ND|NC-SA|NC-ND))?)\s+(\d\.\d)$/.exec(c);
  if (!m?.[1] || !m[2]) return null;
  return `https://creativecommons.org/licenses/${m[1].toLowerCase()}/${m[2]}/`;
}
