// Надстройка над apps/web/vite.config.ts только для `npm run local` / `npm run local:prod`.
// Ничего не меняет в самом приложении: добавляет прокси /media, порт API из флагов запуска
// и (в Codespaces) разрешение внешнего хоста *.app.github.dev.
/* global process, URL */
import { fileURLToPath } from 'node:url';
import { mergeConfig } from 'vite';
import base from '../apps/web/vite.config.ts';

const root = fileURLToPath(new URL('../apps/web', import.meta.url));
const target = `http://localhost:${process.env.VOLNA_API_PORT ?? '4000'}`;
const proxy = { '/api': target, '/media': target };
// В Codespaces Host приходит как <имя>-5173.app.github.dev, Vite по умолчанию такой хост блокирует
const allowedHosts = process.env.VOLNA_ALLOW_ANY_HOST === '1' ? { allowedHosts: true } : {};

const merged = mergeConfig(base, {
  root,
  server: { proxy, ...allowedHosts },
  preview: { proxy },
});

// mergeConfig умеет заменять `allowedHosts: true` только для `server`; в `preview` он дописал бы
// `true` в массив из базового конфига (['.app.github.dev', true]) - задаём значение явно
if (allowedHosts.allowedHosts === true) merged.preview.allowedHosts = true;

export default merged;
