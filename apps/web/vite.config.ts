/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const apiTarget = 'http://localhost:4000';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Volna — музыка',
        short_name: 'Volna',
        description: 'Музыкальный стриминговый сервис',
        lang: 'ru',
        start_url: '/',
        display: 'standalone',
        background_color: '#0f0f14',
        theme_color: '#0f0f14',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        // API и аудио не кэшируем в service worker — только оболочку приложения
        navigateFallbackDenylist: [/^\/api/, /^\/media/],
      },
    }),
  ],
  server: {
    port: 5173,
    // GitHub Codespaces открывает сайт по <имя>-5173.app.github.dev: без этого Vite отвечает 403 «Blocked request»
    // .trycloudflare.com - временная ссылка с ноутбука (cloudflared tunnel --url http://localhost:5173)
    allowedHosts: ['.app.github.dev', '.trycloudflare.com'],
    // /api — REST, /media — обложки каталога; браузер видит один origin, cookie refresh-токена работает без CORS
    proxy: { '/api': apiTarget, '/media': apiTarget },
  },
  preview: {
    allowedHosts: ['.app.github.dev', '.trycloudflare.com'],
    proxy: { '/api': apiTarget, '/media': apiTarget },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
});
