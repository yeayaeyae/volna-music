import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { initAuth } from './auth/session';
import { queryClient } from './queryClient';
import { startListenReporter } from './player/listenReporter';
import { initSettings } from './settings/settingsStore';
import { initSettingsSync } from './settings/sync';
import './styles.css';
import './player.css';

// применяем сохранённое оформление до первого рендера (тему до этого уже выставил скрипт в index.html)
initSettings();
// после входа подтягиваем оформление из профиля, у вошедшего — отправляем изменения
initSettingsSync();
// тихий refresh по httpOnly-cookie: успех — пользователь вошёл, 401 — гость
initAuth();
// отчёт о прослушивании каталога: после 30 с проигрывания — POST /tracks/:id/listen
startListenReporter();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
