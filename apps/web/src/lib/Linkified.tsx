import type { ReactNode } from 'react';

const URL_RE = /(https?:\/\/[^\s)]*[^\s).,;])/g;

/** Текст, в котором адреса http(s) превращены в внешние ссылки (атрибуция CC от Jamendo содержит ссылки). */
export function Linkified({ text }: { text: string }): ReactNode {
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="ext-link">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}
