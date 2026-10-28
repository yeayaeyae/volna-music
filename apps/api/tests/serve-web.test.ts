import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { inlineScriptHashes } from '../src/web-static.js';

const INLINE = "(function () { document.documentElement.dataset.x = '1'; })();";
const INDEX_HTML = `<!doctype html><html><head><script>${INLINE}</script></head>
<body><div id="root"></div><script type="module" src="/assets/index-abc123.js"></script></body></html>`;

let dist: string;

beforeAll(() => {
  dist = mkdtempSync(path.join(os.tmpdir(), 'volna-web-'));
  mkdirSync(path.join(dist, 'assets'));
  writeFileSync(path.join(dist, 'index.html'), INDEX_HTML);
  writeFileSync(path.join(dist, 'assets', 'index-abc123.js'), 'console.log(1);');
  writeFileSync(path.join(dist, 'sw.js'), 'self.skipWaiting();');
  writeFileSync(path.join(dist, 'manifest.webmanifest'), '{"name":"Volna"}');
  writeFileSync(path.join(dist, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
});

afterAll(() => {
  rmSync(dist, { recursive: true, force: true });
});

describe('SERVE_WEB: сайт и API на одном origin', () => {
  const app = () => createApp({ serveWeb: true, webDistDir: dist });

  it('корень и SPA-маршруты отдают index.html без кэша', async () => {
    for (const url of ['/', '/album/42', '/search?q=a']) {
      const res = await request(app()).get(url);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.text).toContain('<div id="root">');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
  });

  it('ассет из /assets/ - вечный кэш', async () => {
    const res = await request(app()).get('/assets/index-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('sw.js, manifest и index.html - no-cache; прочая статика - короткий кэш', async () => {
    for (const url of ['/sw.js', '/manifest.webmanifest', '/index.html']) {
      expect((await request(app()).get(url)).headers['cache-control']).toBe('no-cache');
    }
    const icon = await request(app()).get('/icon.svg');
    expect(icon.status).toBe(200);
    expect(icon.headers['cache-control']).toBe('public, max-age=3600');
  });

  it('неизвестный /api/* и /media/* - JSON 404, а не index.html', async () => {
    for (const url of ['/api/unknown', '/api/auth/nope', '/media/unknown']) {
      const res = await request(app()).get(url);
      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('несуществующий ассет - 404, а не index.html под видом скрипта', async () => {
    const res = await request(app()).get('/assets/missing.js');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('POST на SPA-путь не отдаёт index.html', async () => {
    const res = await request(app()).post('/album/42');
    expect(res.status).toBe(404);
  });

  it('CSP разрешает инлайн-скрипт темы по хэшу, но не unsafe-inline', async () => {
    const res = await request(app()).get('/');
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain(inlineScriptHashes(INDEX_HTML)[0]);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).toMatch(/media-src 'self' blob:/);
  });

  it('без serveWeb фронт не отдаётся', async () => {
    const res = await request(createApp({ serveWeb: false })).get('/');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('serveWeb без сборки - понятная ошибка при создании приложения', () => {
    expect(() => createApp({ serveWeb: true, webDistDir: path.join(dist, 'nope') })).toThrow(
      /сборки фронта нет/,
    );
  });
});

describe('inlineScriptHashes', () => {
  it('считает только инлайновые скрипты', () => {
    expect(inlineScriptHashes(INDEX_HTML)).toHaveLength(1);
    expect(inlineScriptHashes('<script src="/a.js"></script>')).toEqual([]);
  });
});
