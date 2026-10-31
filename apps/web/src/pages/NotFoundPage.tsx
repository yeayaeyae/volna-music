import { Link } from 'react-router';
import { usePageTitle } from '../lib/usePageTitle';

export function NotFoundPage() {
  usePageTitle('Страница не найдена');
  return (
    <section className="empty">
      <h1>Такой страницы нет</h1>
      <p>Возможно, ссылка устарела или в адресе опечатка.</p>
      <Link className="btn btn--primary" to="/">
        На главную
      </Link>
    </section>
  );
}
