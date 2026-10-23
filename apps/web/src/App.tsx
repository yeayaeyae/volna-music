import { Route, Routes } from 'react-router';
import { GuestOnly } from './auth/GuestOnly';
import { Layout } from './components/Layout';
import { CollectionPage } from './pages/CollectionPage';
import { HomePage } from './pages/HomePage';
import { LocalPage } from './pages/LocalPage';
import { LoginPage } from './pages/LoginPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { RegisterPage } from './pages/RegisterPage';
import { SettingsPage } from './pages/SettingsPage';
import { YandexCallbackPage } from './pages/YandexCallbackPage';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="search" element={<PlaceholderPage title="Поиск" />} />
        <Route path="collection" element={<CollectionPage />} />
        <Route path="local" element={<LocalPage />} />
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
        <Route path="*" element={<PlaceholderPage title="Страница не найдена" />} />
      </Route>
    </Routes>
  );
}
