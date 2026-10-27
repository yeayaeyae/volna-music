import { RequireAuth } from '../auth/RequireAuth';
import { PlaceholderPage } from './PlaceholderPage';
import { usePageTitle } from '../lib/usePageTitle';

export function CollectionPage() {
  usePageTitle('Моя коллекция');
  return (
    <RequireAuth title="Моя коллекция">
      <PlaceholderPage title="Моя коллекция" />
    </RequireAuth>
  );
}
