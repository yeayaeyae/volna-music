import { licenseUrl } from '../../lib/license';

/** «Автор · Лицензия»: лицензия ссылкой на текст CC. Мелкий вторичный текст. */
export function LicenseLine({
  artist,
  license,
  source,
  sourceUrl,
  className = '',
}: {
  artist: string;
  license: string | undefined;
  /** Источник трека: у Audius вместо CC-лицензии показываем «Powered by Audius». */
  source?: string | undefined;
  sourceUrl?: string | undefined;
  className?: string;
}) {
  if (source === 'audius') {
    return (
      <p className={`license-line ${className}`.trim()}>
        {artist} ·{' '}
        {sourceUrl ? (
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
            Powered by Audius
          </a>
        ) : (
          'Powered by Audius'
        )}
      </p>
    );
  }
  if (source === 'deezer') {
    return (
      <p className={`license-line ${className}`.trim()}>
        {artist} ·{' '}
        {sourceUrl ? (
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
            Превью: Deezer
          </a>
        ) : (
          'Превью: Deezer'
        )}
      </p>
    );
  }
  if (!license) return null;
  const url = licenseUrl(license);
  return (
    <p className={`license-line ${className}`.trim()}>
      {artist} ·{' '}
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {license}
        </a>
      ) : (
        license
      )}
    </p>
  );
}
