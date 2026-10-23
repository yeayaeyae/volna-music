import { defineConfig, devices } from '@playwright/test';

// E2E-тесты Volna. Запуск: `npm run e2e` из корня репозитория (в `npm test` не входят).
// globalSetup сам поднимает PostgreSQL (55432), применяет миграции, запускает API (4000) и web (5173)
// и по окончании всё останавливает.
export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  globalSetup: './global-setup.ts',
  // все тесты делят один API и одну БД: порядок независим (уникальные email и IP), воркеров немного
  workers: 2,
  fullyParallel: true,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: 'http://localhost:5173',
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
});
