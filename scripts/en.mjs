/**
 * Запускает скрипт сайта по-английски: код проходит через тот же перевод, что и при сборке.
 *
 *   node scripts/en.mjs scripts/previews.ts public/previews.en.json
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const [, , script, ...args] = process.argv;
process.argv.splice(1, process.argv.length - 1, script, ...args);
const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const server = await createServer({ server: { middlewareMode: true, watch: null }, appType: 'custom', logLevel: 'error' });
const { use } = await server.ssrLoadModule('/src/i18n/t.ts');
use('en', { ...json('../src/i18n/data.en.json'), ...json('../src/i18n/en.json') }, json('../src/i18n/names.en.json'));
try {
  await server.ssrLoadModule(`/${script}`);
} finally {
  await server.close();
}
