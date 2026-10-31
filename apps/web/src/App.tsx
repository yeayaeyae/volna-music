import { Route, Routes } from 'react-router';
import { GuestOnly } from './auth/GuestOnly';
import { Layout } from './components/Layout';
import { AlbumPage } from './pages/AlbumPage';
import { ArtistPage } from './pages/ArtistPage';
import { CollectionPage } from './pages/CollectionPage';
import { GalaxyPage } from './pages/GalaxyPage';
import { GenrePage } from './pages/GenrePage';
import { HomePage } from './pages/HomePage';
import { ImportPage } from './pages/ImportPage';
import { MemoriesPage } from './pages/MemoriesPage';
import { LocalPage } from './pages/LocalPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PlaylistPage } from './pages/PlaylistPage';
import { RegisterPage } from './pages/RegisterPage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { StatusPage } from './pages/StatusPage';
import { YandexCallbackPage } from './pages/YandexCallbackPage';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="artist/:slug" element={<ArtistPage />} />
        <Route path="album/:id" element={<AlbumPage />} />
        <Route path="genre/:slug" element={<GenrePage />} />
        <Route path="playlist/:id" element={<PlaylistPage />} />
        <Route path="status" element={<StatusPage />} />
        <Route path="collection" element={<CollectionPage />} />
        <Route path="galaxy" element={<GalaxyPage />} />
        <Route path="memories" element={<MemoriesPage />} />
        <Route path="local" element={<LocalPage />} />
        <Route path="import" element={<ImportPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route
          path="login"
          element={
            <GuestOnly>
              <LoginPage />
            </GuestOnly>
          }
        />
        <Route
          path="register"
          element={
            <GuestOnly>
              <RegisterPage />
            </GuestOnly>
          }
        />
        <Route path="auth/yandex/callback" element={<YandexCallbackPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
