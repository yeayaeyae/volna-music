import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import { createSeoRenderer } from './seo.js';

/** Домены Jamendo: аудио (prod-1.storage.jamendo.com, редирект /media/stream) и обложки (usercontent). */
export const JAMENDO_ORIGINS = ['https://*.jamendo.com'];

const YEAR_SEC = 365 * 24 * 60 * 60;

/** Файлы, которые браузер обязан перепроверять: от них зависит, какие версии ассетов загрузятся. */
const REVALIDATE_FILES = new Set(['index.html', 'sw.js', 'registerSW.js', 'manifest.webmanifest']);

/** Пути, которые принадлежат API: SPA-фолбэк на них не отвечает (JSON 404 из notFound). */
const API_PATH = /^\/(api|media)(\/|$)/;

/** sha256-хэши инлайновых <script> из index.html: CSP разрешает именно их, а не 'unsafe-inline'. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = match[1] ?? '';
    if (body.trim() === '') continue;
    hashes.push(`'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return hashes;
}

/**
 * Content-Security-Policy для режима «всё в одном»: стандартная политика helmet + инлайновый
 * скрипт темы из index.html (по хэшу) + адрес хранилища для аудио и картинок (presigned URL
 * ведёт на внешний origin, например Supabase Storage).
 */
export function webCsp(html: string, storageOrigin: string | undefined, upgradeInsecure = true) {
  const directives = { ...helmet.contentSecurityPolicy.getDefaultDirectives() };
  const external = storageOrigin ? [storageOrigin] : [];
  directives['script-src'] = ["'self'", ...inlineScriptHashes(html)];
  // Audius: стрим редиректит на content-node с разными доменами, обложки лежат на разных CDN,
  // стабильного списка нет - разрешён любой https
  directives['media-src'] = ["'self'", 'blob:', ...external, ...JAMENDO_ORIGINS, 'https:'];
  directives['img-src'] = ["'self'", 'data:', 'blob:', ...external, ...JAMENDO_ORIGINS, 'https:'];
  directives['worker-src'] = ["'self'", 'blob:'];
  directives['connect-src'] = ["'self'", ...external];
  // на http (локальный запуск, туннель в dev) апгрейд до https сломал бы подресурсы
  if (!upgradeInsecure) delete directives['upgrade-insecure-requests'];
  return directives;
}

function cacheControlFor(filePath: string, distDir: string): string {
  const relative = path.relative(distDir, filePath).split(path.sep).join('/');
  // имена в assets/ содержат хэш содержимого - кэш можно сделать вечным
  if (relative.startsWith('assets/')) return `public, max-age=${YEAR_SEC}, immutable`;
  if (REVALIDATE_FILES.has(relative)) return 'no-cache';
  return 'public, max-age=3600';
}

/**
 * Подключает собранный фронт (apps/web/dist). Вызывать ПОСЛЕ /api и /media и ДО notFound:
 * неизвестный /api/* остаётся JSON-404, а любой другой GET без файла получает index.html (SPA).
 */
export function mountWeb(app: Express, distDir: string, options: { origin?: string } = {}): void {
  const indexFile = path.join(distDir, 'index.html');
  if (!existsSync(indexFile)) {
    throw new Error(
      `SERVE_WEB=1, но сборки фронта нет: ${indexFile} (npm run build -w @volna/web)`,
    );
  }
  // SEO-теги подставляются в шаблон, прочитанный один раз; без origin - отдаётся обычный index.html
  const seo = options.origin
    ? createSeoRenderer({ template: readIndexHtml(distDir), origin: options.origin })
    : null;

  const staticFiles = express.static(distDir, {
    index: false,
    // вечный кэш и no-cache задаёт setHeaders; etag/lastModified оставляем для 304
    setHeaders: (res, filePath) => {
      res.setHeader('Cache-Control', cacheControlFor(filePath, distDir));
    },
  });

  const spaFallback: RequestHandler = async (req, res, next) => {
    if (
      (req.method !== 'GET' && req.method !== 'HEAD') ||
      API_PATH.test(req.path) ||
      req.path.startsWith('/assets/')
    ) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    const html = seo ? await seo.render(req.path) : null;
    if (html !== null) {
      res.type('html').send(html);
      return;
    }
    res.sendFile(indexFile, (error) => {
      if (error) next(error);
    });
  };

  app.use(staticFiles);
  app.use(spaFallback);
}

/** Текст index.html для расчёта CSP (пустая строка, если сборки нет - ошибку выдаст mountWeb). */
export function readIndexHtml(distDir: string): string {
  try {
    return readFileSync(path.join(distDir, 'index.html'), 'utf8');
  } catch {
    return '';
  }
}
