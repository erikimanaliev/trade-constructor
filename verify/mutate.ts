/**
 * Проверка самой проверки. Портит формулы сайта по одной (плюс на минус, «больше» на «больше или равно», n - 1 на n)
 * и смотрит, изменилось ли после этого хоть одно число из тех, что сверяет второй расчёт. Не изменилось: такую ошибку скрипт пропустит.
 *
 *   npx tsx verify/mutate.ts [сколько ошибок, по умолчанию 200] [номер набора] [часть пути к файлу или места через запятую: stats/iv.ts:127,calc/margins.ts:39]
 *
 * Сами исходники не трогает: работает с копиями в .verify/mutants. Отчёт: .verify/mutants.md
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */
const ROOT = resolve(import.meta.dirname, '..');
const HOME = join(ROOT, '.verify/mutants');
const COUNT = Number(process.argv[2] ?? 200);
const SEED = Number(process.argv[3] ?? 1);
const ONLY = process.argv[4] ?? '';
const WORKERS = Math.min(4, availableParallelism());

/** Где лежат формулы. Тексты, подсказки и экраны сюда не входят: чисел они не меняют */
const PLACES: Record<string, string[]> = {
  Показатели: ['calc', 'catalog', 'catalog/complex'],
  'Своя формула': ['lang/functions.ts', 'lang/ops.ts', 'lang/evaluate.ts'],
  'Модели и методы': ['stats', 'model/estimate.ts', 'model/design.ts', 'model/dynamic.ts', 'model/event.ts', 'model/frame.ts', 'model/pairs.ts', 'model/panel.ts', 'model/gravity.ts', 'model/hausman.ts'],
  'Чтение данных': ['data/trade.ts', 'data/grid.ts', 'data/macro.ts', 'data/reporting.ts', 'data/series.ts', 'data/classes.ts'],
};
const SWAPS: [RegExp, (m: string) => string][] = [
  [/ \+ /g, () => ' - '],
  [/ - /g, () => ' + '],
  [/ \* /g, () => ' / '],
  [/ \/ /g, () => ' * '],
  [/ (>|<) /g, (m) => m.replace(/[<>]/, (x) => `${x}=`)],
  [/ (>=|<=) /g, (m) => m.replace('=', '')],
  [/ (===|!==) /g, (m) => (m === ' === ' ? ' !== ' : ' === ')],
  [/ && /g, () => ' || '],
  [/Math\.(max|min)\(/g, (m) => (m.includes('max') ? 'Math.min(' : 'Math.max(')],
  [/(?<![\w.'])(100|1000|0\.5|1e4|1e6)(?![\w.'])/g, (m) => String(Number(m) * 1.01)],
];
interface Mutant {
  group: string;
  file: string;
  line: number;
  was: string;
  now: string;
  text: string;
}

function random(seed: number) {
  let s = seed * 2654435761;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function all(): Mutant[] {
  const out: Mutant[] = [];
  for (const [group, places] of Object.entries(PLACES))
    for (const place of places) {
      const at = join(ROOT, 'src/engine', place);
      let files: string[];
      try {
        files = statSync(at).isDirectory() ? readdirSync(at).filter((f) => f.endsWith('.ts') && !/^(refs|types|background|index)\.ts$/.test(f)).map((f) => join(place, f)) : [place];
      } catch {
        continue;
      }
      for (const file of files) {
        if (!ONLY.includes(':') && !file.includes(ONLY)) continue;
        const lines = readFileSync(join(ROOT, 'src/engine', file), 'utf8').split('\n');
        let say = '';
        lines.forEach((text, line) => {
          // Выводы словами (функции say) не портим: проверка сверяет числа, а не фразы, и заранее известно, что это мимо
          if (say) return void (text.startsWith(`${say}}`) && (say = ''));
          const talk = /^(\s+)say\(.*\{$/.exec(text);
          if (talk) return void (say = talk[1]);
          if (ONLY.includes(':') && !ONLY.split(',').includes(`${file}:${line + 1}`)) return;
          const formula = /\b(expr|sheet):/.test(text);
          // Комментарии, типы и строки с русским текстом чисел не считают. Формулы показателей записаны по-русски, их берём
          if (/^\s*(\/?\*|\/\/|import|export type|type |interface )/.test(text) || (/[а-яё]/i.test(text) && !formula)) return;
          for (const [find, swap] of SWAPS)
            for (const m of text.matchAll(find)) {
              const now = swap(m[0]);
              out.push({ group, file, line: line + 1, was: m[0].trim(), now: now.trim(), text: text.slice(0, m.index) + now + text.slice(m.index + m[0].length) });
            }
        });
      }
    }
  return out;
}

const run = (dir: string, args: string[], seconds: number) =>
  new Promise<string>((done) => {
    const child = spawn(process.execPath, args, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    child.stderr.on('data', (x) => (said = (said + x).slice(-4000)));
    let late = false;
    const stop = setTimeout(() => ((late = true), child.kill('SIGKILL')), seconds * 1000);
    child.on('close', (code) => (clearTimeout(stop), done(code === 0 ? '' : late ? 'завис' : `упал: ${/^\S*Error.*$/m.exec(said)?.[0] ?? code}`)));
  });
const tsx = join(ROOT, 'node_modules/tsx/dist/cli.mjs');
const vitest = join(ROOT, 'node_modules/vitest/vitest.mjs');
const METHODS = /METHODS = "([^"]+)"/.exec(readFileSync(join(ROOT, 'verify/run.py'), 'utf8'))![1].split(' ');

/** Числа, которые сверяет второй расчёт, и ничего больше. Таблицы режем по столбцам: рядом с миллиардами долларов сдвиг доли иначе не заметен */
function numbers(dir: string, name: string): any {
  const j = JSON.parse(readFileSync(join(dir, '.verify/site', name), 'utf8'));
  if (name === 'indicators.json') return j.map((s: any) => ({ error: s.error, rows: s.rows?.map((r: any) => r.id), y: s.cols ? s.cols.map((_: string, k: number) => s.y.filter((_: number, n: number) => n % s.cols.length === k)) : s.y }));
  if (name === 'formulas.json') return Object.values(j.answers).map((s: any) => ({ error: s.error, y: s.y }));
  if (name.startsWith('models')) return Object.values(j).map((s: any) => ({ names: s.names, beta: s.beta, se: s.se, p: s.p, n: s.n, first: s.first, overid: s.overid, dwh: s.dwh, ev: s.ev, hausman: s.hausman, gaps: s.gaps }));
  return j;
}
/** Отличие крупнее того, что второй расчёт прощает из-за округления. Возвращает место, где оно нашлось */
function differs(a: any, b: any, scale = 0): string {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) > Math.max(2e-6 * Math.abs(b), 2e-6 * Math.min(1, scale), scale * 1e-7, 1e-12) ? ` ${a} вместо ${b}` : '';
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const top = Array.isArray(b) && typeof b[0] === 'number' ? b.reduce((s: number, x: any) => Math.max(s, Math.abs(x ?? 0)), 0) : 0;
    for (const k of keys) {
      const where = differs(a[k], b[k], top);
      if (where) return `/${k}${where}`;
    }
    return '';
  }
  return (a ?? null) !== (b ?? null) ? ` ${JSON.stringify(a)?.slice(0, 60)} вместо ${JSON.stringify(b)?.slice(0, 60)}` : '';
}

const PROBES = {
  indicators: { args: ['indicators'], files: ['indicators.json', 'formulas.json'] },
  'models-1': { args: ['models', '1/2'], files: ['models-1.json'] },
  'models-2': { args: ['models', '2/2'], files: ['models-2.json'] },
  series: { args: ['series'], files: ['series.json'] },
};
type Probe = keyof typeof PROBES;

function workshop(n: number | string): string {
  const dir = join(HOME, String(n));
  mkdirSync(join(dir, '.verify'), { recursive: true });
  for (const x of ['src', 'verify', 'scripts', 'tests', 'package.json', 'tsconfig.json', 'vite.config.ts']) cpSync(join(ROOT, x), join(dir, x), { recursive: true });
  for (const x of ['node_modules', 'data', '.baci']) symlinkSync(join(ROOT, x), join(dir, x), 'junction');
  return dir;
}

rmSync(HOME, { recursive: true, force: true });
const base = workshop('base');
const began = Date.now();
for (const r of await Promise.all(Object.values(PROBES).map((p) => run(base, [tsx, 'verify/site.ts', ...p.args], 300)))) if (r) throw new Error('Сайт не посчитался и без ошибок');
// Без этих двух строк упавшая сама по себе проверка выглядела бы как пойманная ошибка
if (await run(base, [vitest, 'run', ...METHODS.map((x) => `tests/${x}.test.ts`)], 300)) throw new Error('Эталоны методов не сошлись и без ошибок');
if ((await run(base, [tsx, 'verify/laws.ts'], 300)) || JSON.parse(readFileSync(join(base, '.verify/out/laws.json'), 'utf8')).some((r: any) => r.bad)) throw new Error('Законы нарушены и без ошибок');
const truth: Record<string, any> = Object.fromEntries(Object.values(PROBES).flatMap((p) => p.files.map((f) => [f, numbers(base, f)])));

const pool = all();
const next = random(SEED);
const picked: Mutant[] = [];
// Поровну на файл не делим: где формул больше, там и ошибок больше
while (picked.length < COUNT && pool.length) picked.push(pool.splice(Math.floor(next() * pool.length), 1)[0]);
console.log(`мест для ошибок ${pool.length + picked.length}, пробую ${picked.length}`);

async function test(m: Mutant, dir: string): Promise<string> {
  const file = join(dir, 'src/engine', m.file);
  const clean = readFileSync(file, 'utf8');
  const lines = clean.split('\n');
  lines[m.line - 1] = m.text;
  writeFileSync(file, lines.join('\n'));
  try {
    const math = m.group === 'Модели и методы';
    const order: Probe[] = math ? ['series', 'models-1', 'models-2', 'indicators'] : m.file.startsWith('data/') ? ['indicators', 'series', 'models-1', 'models-2'] : ['indicators'];
    if (math && (await run(dir, [vitest, 'run', ...METHODS.map((x) => `tests/${x}.test.ts`), '--bail=1', '--maxWorkers=1'], 90))) return 'эталоны методов';
    for (const p of order) {
      const { args, files } = PROBES[p];
      const fell = await run(dir, [tsx, 'verify/site.ts', ...args], 200);
      if (fell) return `${p}: ${fell}`;
      for (const f of files) {
        const where = differs(numbers(dir, f), truth[f]);
        if (where) return `${f}${where}`;
      }
    }
    if (!math) {
      const fell = await run(dir, [tsx, 'verify/laws.ts'], 200);
      if (fell) return `законы: ${fell}`;
      if (JSON.parse(readFileSync(join(dir, '.verify/out/laws.json'), 'utf8')).some((r: any) => r.bad)) return 'законы';
    }
    return '';
  } finally {
    writeFileSync(file, clean);
  }
}

const results: (Mutant & { by: string })[] = [];
const queue = [...picked];
await Promise.all(
  Array.from({ length: WORKERS }, async (_, n) => {
    const dir = workshop(n);
    for (let m = queue.shift(); m; m = queue.shift()) {
      const by = await test(m, dir);
      results.push({ ...m, by });
      console.log(`${by ? 'поймано' : 'ПРОПУЩЕНО'} src/engine/${m.file}:${m.line} ${m.was} на ${m.now}. ${by.slice(0, 160)}`);
      if (results.length % 20 === 0) console.log(`${results.length} из ${picked.length}, поймано ${results.filter((r) => r.by).length}, ${Math.round((Date.now() - began) / 60000)} мин`);
    }
  }),
);

const percent = (list: typeof results) => `${list.filter((r) => r.by).length} из ${list.length} (${Math.round((list.filter((r) => r.by).length / list.length) * 100)} %)`;
const missed = results.filter((r) => !r.by).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
const text = [
  `Испорчено мест: ${results.length}, поймано ${percent(results)}. Набор ${SEED}.`,
  '',
  ...Object.keys(PLACES).flatMap((g) => (results.some((r) => r.group === g) ? [`- ${g}: ${percent(results.filter((r) => r.group === g))}`] : [])),
  '',
  'Не поймано. Это либо место, которое ни одно сверяемое число не задевает, либо замена, от которой ничего не меняется:',
  '',
  ...missed.map((r) => `- src/engine/${r.file}:${r.line} \`${r.was}\` на \`${r.now}\``),
].join('\n');
writeFileSync(join(ROOT, '.verify/mutants.md'), `${text}\n`);
writeFileSync(join(ROOT, '.verify/mutants.json'), JSON.stringify(results));
rmSync(HOME, { recursive: true, force: true });
console.log(text);
