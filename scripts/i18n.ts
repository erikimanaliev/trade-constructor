/**
 * Какие русские строки сайта ещё без перевода. Список кладёт в src/i18n/todo.json.
 *
 *   npx tsx scripts/i18n.ts [ветка ...]    ветки: заодно посмотреть код, который ещё не влит
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { rewrite, type Found } from './i18n-plugin';

const sh = (c: string) => execSync(c, { encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] });
const list = (ref: string) => sh(`git ls-tree -r --name-only ${ref} src`).split('\n').filter((f) => /\.tsx?$/.test(f) && !f.includes('/i18n/'));

export function keys(refs: string[] = []): Map<string, string> {
  const out = new Map<string, string>();
  const add = (code: string, file: string) => {
    const found: Found[] = [];
    rewrite(code, file, found);
    for (const f of found) if (/[А-Яа-яЁё]/.test(f.key) && !out.has(f.key)) out.set(f.key, file);
  };
  for (const f of sh("git ls-files -co --exclude-standard src").split('\n')) if (/\.tsx?$/.test(f) && !f.includes('/i18n/')) add(readFileSync(f, 'utf8'), f);
  for (const r of refs) for (const f of list(r)) add(sh(`git show ${r}:${f}`), f);
  return out;
}

export const dictionary = (): Record<string, string> => Object.assign({}, ...['data.en', 'en'].map((n) => JSON.parse(readFileSync(`src/i18n/${n}.json`, 'utf8'))));

if (process.argv[1]?.endsWith('i18n.ts')) {
  const dict = dictionary();
  const all = keys(process.argv.slice(2));
  const todo = Object.fromEntries([...all].filter(([k]) => !(k in dict)));
  writeFileSync('src/i18n/todo.json', JSON.stringify(todo, null, 1));
  console.log(`Строк ${all.size}, без перевода ${Object.keys(todo).length}`);
}
