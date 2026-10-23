import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // общий пакет поставляется исходниками на TS, поэтому вшиваем его в сборку
  noExternal: ['@volna/shared'],
});
