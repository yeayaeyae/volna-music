import { defineConfig } from 'tsup';

export default defineConfig({
  // server - API; bootstrap - миграции и сиды для prod-образа (без sequelize-cli и tsx)
  entry: ['src/server.ts', 'src/bootstrap.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // общий пакет поставляется исходниками на TS, поэтому вшиваем его в сборку
  noExternal: ['@volna/shared'],
});
