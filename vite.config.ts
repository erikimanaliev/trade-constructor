import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { i18n } from './scripts/i18n-plugin';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * При разработке и предпросмотре данные отдаются по тем же адресам, что и на сайте:
 * /data/... это папка data, /data/baci/... это собранные куски BACI. В сборку данные не входят, их кладут рядом.
 */
function localData(): Plugin {
  const serve = (req: { url?: string; method?: string }, res: import('node:http').ServerResponse, next: () => void) => {
    const url = decodeURIComponent((req.url ?? '').split('?')[0]);
    if (!url.startsWith('/data/')) return next();
    const root = url.startsWith('/data/baci/') ? here('./.baci') : here('./data');
    const file = path.join(root, path.normalize('/' + url.slice(url.startsWith('/data/baci/') ? 11 : 6)));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.statusCode = 404;
      return res.end();
    }
    res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
    res.setHeader('Content-Length', fs.statSync(file).size);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  };
  return {
    name: 'local-data',
    configureServer: (s) => void s.middlewares.use(serve),
    configurePreviewServer: (s) => void s.middlewares.use(serve),
  };
}

export default defineConfig({
  // Пути относительные: собранный сайт можно положить на любой статический хостинг и в любую папку.
  base: './',
  plugins: [i18n(), react(), localData()],
  resolve: { alias: { '@': here('./src') } },
  // Воркеру нужен словарь отдельным файлом, поэтому и его сборка в модулях
  worker: { format: 'es', plugins: () => [i18n()] },
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
