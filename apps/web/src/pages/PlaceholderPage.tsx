import { usePageTitle } from '../lib/usePageTitle';

export function PlaceholderPage({ title }: { title: string }) {
  usePageTitle(title);
  return (
    <section>
      <h1>{title}</h1>
      <p className="muted">Раздел в разработке.</p>
    </section>
  );
}
