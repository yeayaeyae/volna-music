import { mulberry32, seedFromString } from './synth.js';

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Переносит текст по словам на строки не длиннее maxChars (не более maxLines строк). */
export function wrapTitle(text: string, maxChars = 14, maxLines = 3): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (current && `${current} ${word}`.length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1]}…`;
    return kept;
  }
  return lines;
}

/**
 * SVG-обложка 600x600: градиент по оттенку `hue`, несколько полупрозрачных кругов (форма зависит от названия),
 * название альбома и имя артиста. Без внешних ресурсов и скриптов.
 */
export function renderCoverSvg(options: { title: string; artist: string; hue: number }): string {
  const { title, artist, hue } = options;
  const rnd = mulberry32(seedFromString(`${title}/${artist}`));
  const hue2 = (hue + 40 + Math.floor(rnd() * 60)) % 360;
  const circles = Array.from({ length: 5 }, () => {
    const cx = Math.floor(rnd() * 600);
    const cy = Math.floor(rnd() * 600);
    const r = 60 + Math.floor(rnd() * 160);
    const opacity = (0.08 + rnd() * 0.17).toFixed(2);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" fill-opacity="${opacity}"/>`;
  }).join('');
  const lines = wrapTitle(title);
  const startY = 330 - (lines.length - 1) * 28;
  const titleLines = lines
    .map(
      (line, i) =>
        `<text x="48" y="${startY + i * 56}" font-family="Arial, Helvetica, sans-serif" font-size="46" font-weight="700" fill="#fff">${escapeXml(line)}</text>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600" role="img" aria-label="${escapeXml(title)} — ${escapeXml(artist)}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,45%)"/><stop offset="1" stop-color="hsl(${hue2},75%,25%)"/></linearGradient></defs>
<rect width="600" height="600" fill="url(#g)"/>${circles}
${titleLines}
<text x="48" y="552" font-family="Arial, Helvetica, sans-serif" font-size="26" fill="#fff" fill-opacity="0.85">${escapeXml(artist)}</text>
</svg>
`;
}
