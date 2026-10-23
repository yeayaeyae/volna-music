import { RequireAuth } from '../auth/RequireAuth';
import { PlaceholderPage } from './PlaceholderPage';

export function CollectionPage() {
  return (
    <RequireAuth title="Моя коллекция">
      <PlaceholderPage title="Моя коллекция" />
    </RequireAuth>
  );
}
