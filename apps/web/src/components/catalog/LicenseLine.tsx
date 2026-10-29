import { licenseUrl } from '../../lib/license';

/** «Автор · Лицензия»: лицензия ссылкой на текст CC. Мелкий вторичный текст. */
export function LicenseLine({
  artist,
  license,
  className = '',
}: {
  artist: string;
  license: string | undefined;
  className?: string;
}) {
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
