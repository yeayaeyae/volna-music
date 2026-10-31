/** Параметры query, значения которых нельзя писать в логи (токены доступа, подписи presigned URL). */
const SENSITIVE_NAME = /^(?:token|access_token|client_id|x-amz-[a-z-]+|signature|lat|lng)$/i;

/**
 * Имя параметра как его увидит сервер: `+` -> пробел, процент-последовательности декодируются
 * (до трёх уровней - с запасом на двойное кодирование); битые последовательности остаются как есть.
 */
function decodeName(raw: string): string {
  let name = raw.replace(/\+/g, ' ');
  for (let i = 0; i < 3 && name.includes('%'); i++) {
    const decoded = name.replace(/(?:%[0-9a-f]{2})+/gi, (sequence) => {
      try {
        return decodeURIComponent(sequence);
      } catch {
        return sequence;
      }
    });
    if (decoded === name) break;
    name = decoded;
  }
  return name;
}

function isSensitive(rawName: string): boolean {
  // `token[]` / `token[a]` - тоже токен
  return SENSITIVE_NAME.test(decodeName(rawName).replace(/\[.*$/s, ''));
}

/**
 * Заменяет значения секретных query-параметров на [redacted]: `/stream?token=abc` ->
 * `/stream?token=[redacted]`. Имена сначала декодируются (`?%74oken=` - тоже `token`).
 */
export function redactUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;
  const hashStart = url.indexOf('#', queryStart);
  const queryEnd = hashStart === -1 ? url.length : hashStart;

  const query = url
    .slice(queryStart + 1, queryEnd)
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1 || !isSensitive(pair.slice(0, eq))) return pair;
      return `${pair.slice(0, eq + 1)}[redacted]`;
    })
    .join('&');
  return `${url.slice(0, queryStart + 1)}${query}${url.slice(queryEnd)}`;
}
