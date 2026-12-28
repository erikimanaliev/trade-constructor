/**
 * Сайт против чужих публикаций: ловит неверные определения и ошибки в данных, которые второй расчёт по тем же данным не заметит.
 *
 *   npx tsx verify/published.ts
 *
 * 1. Показатели Всемирного банка и WITS за 2019 год (values.json, скачивает published.py). Данные там другие: отчёты стран, а не BACI.
 *    Поэтому сверяем не каждое число, а среднее отличие и порядок стран.
 * 2. Гравитационные модели из учебника ВТО и ЮНКТАД: Yotov, Piermartini, Monteiro, Larch (2016), An Advanced Guide to Trade Policy Analysis,
 *    глава 1. Данные те же, поэтому числа обязаны совпасть до последнего напечатанного знака.
 *    Данные: github.com/pachadotdev/tradepolicy, CC BY 4.0, отобраны нужные столбцы и годы. Ответы: r.tiid.org/R_structural_gravity.
 * 3. Индекс сложности экономики за 2023 год (список в Википедии по Атласу и OEC): другие коды товаров, поэтому только порядок стран.
 * 4. Слепой пересчёт (blind.json): 27 чисел, посчитанных по формулам из статей тем, кто кода сайта не видел.
 * 5. Таблицы известных статей (papers.ts): Santos Silva и Tenreyro (2006), Arellano и Bond (1991).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { diskStore } from '../scripts/node-store';
import { INDICATOR } from '../src/engine/catalog';
import { decodeParquet } from '../src/engine/data/store';
import { BY_ISO } from '../src/engine/refs';
import { runRecipe } from '../src/engine/run';
import { fit } from '../src/engine/stats/fit';
import { close, papers } from './papers';
import { correlation } from './rank';

/* eslint-disable @typescript-eslint/no-explicit-any */
const HERE = import.meta.dirname;
const OUT = resolve(HERE, '../.verify/out');
const store = diskStore();
const V = JSON.parse(readFileSync(join(HERE, 'published/values.json'), 'utf8')) as Record<string, any>;
const YEAR = String(V.year);
type Row = [string, number | null, number | null];
const report: { what: string; checked: number; bad: number; worst: Row[]; info?: string }[] = [];
const add = (what: string, checked: number, bad: Row[], info = '') => {
  report.push({ what, checked, bad: bad.length, worst: bad.slice(0, 3) });
  if (process.argv[2]) console.log(what, checked, info, JSON.stringify(bad.slice(0, 5)));
};

const median = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)];
async function ask(id: string, p: any): Promise<Map<string, Record<string, number>>> {
  const { outcome: o } = (await runRecipe(store, { v: 1, view: {}, mode: 'indicator', id, p: { ...INDICATOR.get(id)!.defaults, ...p } } as any)) as any;
  const names: string[] = o.columns ? o.columns.cols.map((c: any) => c.id) : o.table.axis.labels;
  const { rows, y } = o.columns ?? o.table;
  return new Map(rows.map((r: any, n: number) => [r.id, Object.fromEntries(names.map((c, k) => [c, y[n * names.length + k]]))]));
}

/** Часть строк публикации, которая обязана найтись на сайте: по нескольким удачным строкам судить о показателе нельзя */
const COVER = 0.9;

/** У сайта и у публикации один смысл: обычная страна отличается не больше чем на most, порядок стран почти тот же. Числа меньше least считаем за least: 0,1 % против 0,2 % это не двойная разница */
function similar(what: string, ours: Map<string, number>, theirs: Map<string, number>, most: number, order: number, least = 1e-9) {
  const wanted = [...theirs].filter(([k, v]) => Number.isFinite(v) && asked.has(k.split('|')[0]));
  const both = wanted.filter(([k]) => Number.isFinite(ours.get(k) ?? NaN));
  const [a, b] = [both.map(([k]) => ours.get(k)!), both.map(([, v]) => v)];
  const off = median(a.map((x, n) => Math.abs(x - b[n]) / Math.max(Math.abs(x), Math.abs(b[n]), least)));
  const shift = median(a.map((x, n) => x - b[n])) / median(b.map(Math.abs));
  const same = correlation(a, b);
  if (process.argv[2] === 'far') console.log(both.map(([k], n) => [k, +a[n].toFixed(2), +b[n].toFixed(2)] as [string, number, number]).sort((p, q) => Math.abs(q[1] - q[2]) - Math.abs(p[1] - p[2])).slice(0, 14).join(' | '));
  const bad: Row[] = [];
  if (both.length < 10 || both.length < COVER * wanted.length) bad.push([`общих строк ${both.length} из ${wanted.length}`, null, null]);
  if (!(off <= most)) bad.push([`обычное отличие ${(off * 100).toFixed(1)} %, а должно быть не больше ${most * 100} %`, null, null]);
  if (!(same >= order)) bad.push([`порядок стран совпадает на ${same.toFixed(3)}, а должен не меньше чем на ${order}`, null, null]);
  add(what, both.length, bad, `отличие ${(off * 100).toFixed(1)} %, сдвиг ${(shift * 100).toFixed(1)} %, порядок ${same.toFixed(3)}`);
}

// 1. Показатели --------------------------------------------------------------
const have = BY_ISO;
// Карликовые страны и территории не берём: там одна поставка меняет всё, а отчётов часто нет вовсе
const people = JSON.parse(readFileSync(join(HERE, '../data/wb/SP.POP.TOTL.json'), 'utf8'));
const list = Object.keys(V.openness).filter((c) => have.has(c) && people.v[c]?.[V.year - people.from] >= 1e6);
const asked = new Set(list);
const years = [V.year, V.year];
const pluck = async (id: string, p: any, times = 1) => new Map([...(await ask(id, { countries: list, years, ...p }))].map(([k, r]) => [k, r[YEAR] * times]));
const theirs = (key: string) => new Map(Object.entries(V[key] as Record<string, number>));

similar('Открытость экономики, Всемирный банк', await pluck('openness', { flow: 'turnover' }, 100), theirs('openness'), 0.15, 0.9);
const GEMS = ['7101', '710210', '710231', '710239', '7103', '7104'];
for (const [kind, name] of Object.entries({ fuels: 'топливо', ores: 'руды и металлы', food: 'продовольствие', agri: 'сельхозсырьё', manuf: 'промышленные товары' }))
  // Ввоз у стран похож: доля топлива у средней половины стран 10–18 %, а в вывозе 1–24 %. Чем теснее доли, тем легче странам поменяться местами из-за разницы данных, поэтому порог ниже
  for (const flow of ['x', 'm']) {
    const ours = await pluck('commodity', { flow, variant: kind }, 100);
    // Драгоценные камни (МСТК 667) у ЮНКТАД, а с ней и у сайта, стоят рядом с золотом, а Всемирный банк относит их к промышленным товарам
    if (kind === 'manuf') for (const [c, part] of await pluck('goods-share', { flow, partners: [], products: GEMS }, 100)) ours.set(c, (ours.get(c) ?? NaN) + (part || 0));
    similar(`Доля группы «${name}» ${flow === 'x' ? 'в вывозе' : 'во ввозе'}, Всемирный банк`, ours, theirs(`${kind}.${flow}`), 0.15, flow === 'x' ? 0.85 : 0.8, 5);
  }
// WITS печатает нормированный индекс: (H - 1/n) / (1 - 1/n)
similar('Концентрация покупателей (HHI), WITS', await pluck('hhi', { flow: 'x', by: 'partner', variant: 'norm' }, 1e-4), theirs('hhi'), 0.2, 0.85);

const shares = new Map<string, number>();
const rca = new Map<string, number>();
const GROUPS = [...new Set(Object.keys(V.share).map((k) => k.split('|')[1]))];
for (const c of new Set(Object.keys(V.share).map((k) => k.split('|')[0]))) {
  const p = { countries: [c], years, level: 2 };
  const [s, a] = [await ask('structure', { ...p, flow: 'x', by: 'product' }), await ask('arca', p)];
  for (const g of GROUPS) {
    const [from, to] = g.split('_')[0].split('-').map(Number);
    let [own, lead] = [0, 0];
    for (let h = from; h <= to; h++) {
      const id = String(h).padStart(2, '0');
      own += s.get(id)?.[YEAR] || 0;
      lead += (a.get(id)?.[YEAR] || 0) / 100;
    }
    shares.set(`${c}|${g}`, own * 100);
    rca.set(`${c}|${g}`, own / (own - lead));
  }
}
similar('Доли групп товаров в вывозе, WITS', shares, theirs('share'), 0.15, 0.95);
similar('Выявленные преимущества (RCA) по группам, WITS', rca, theirs('rca'), 0.2, 0.93);

// 2. Модели из учебника --------------------------------------------------------
const file = readFileSync(join(HERE, 'published/agtpa.parquet'));
const D = await decodeParquet(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
const N = D.i.length;
const make = (f: (r: number) => number) => Float64Array.from({ length: N }, (_, r) => f(r));
/** Сумма по группе, возвращённая в каждую строку */
function total(key: (r: number) => string, x: ArrayLike<number>) {
  const s = new Map<string, number>();
  for (let r = 0; r < N; r++) s.set(key(r), (s.get(key(r)) ?? 0) + x[r]);
  return make((r) => s.get(key(r))!);
}
const it = (r: number) => `${D.i[r]}|${D.t[r]}`;
const jt = (r: number) => `${D.j[r]}|${D.t[r]}`;
const X: Record<string, Float64Array> = { ln_trade: make((r) => Math.log(D.trade[r])), ln_dist: make((r) => Math.log(D.dist[r])) };
for (const k of ['trade', 'cntg', 'lang', 'clny', 'rta', 'lead4', 'lag4', 'lag8', 'lag12']) X[k] = make((r) => D[k][r]);
const [Y, E] = [total(it, D.trade), total(jt, D.trade)];
X.ln_y = make((r) => Math.log(Y[r]));
X.ln_e = make((r) => Math.log(E[r]));
const world = total((r) => String(D.t[r]), D.trade);
X.ln_rem_exp = total(it, make((r) => D.dist[r] / (E[r] / world[r]))).map(Math.log);
X.ln_rem_imp = total(jt, make((r) => D.dist[r] / (Y[r] / world[r]))).map(Math.log);
for (const y of [1986, 1990, 1994, 1998, 2002]) X[`border_${y}`] = make((r) => Number(D.i[r] !== D.j[r] && D.t[r] === y));
const code = (key: (r: number) => string) => {
  const m = new Map<string, number>();
  return make((r) => (m.has(key(r)) || m.set(key(r), m.size), m.get(key(r))!));
};
const FE: Record<string, Float64Array> = { it: code(it), jt: code(jt), pair: make((r) => D.pair[r] + (D.i[r] === D.j[r] ? 1e5 : 0)), home: make((r) => (D.i[r] === D.j[r] ? D.i[r] : -1)) };

type Book = { name: string; y: 'ln_trade' | 'trade'; home?: boolean; fe: string[]; n: number; want: Record<string, [number, number]> };
const GEO = ['cntg', 'lang', 'clny'];
const BORDERS = [1986, 1990, 1994, 1998, 2002].map((y) => `border_${y}`);
const BOOK: (Book & { more?: string[] })[] = [
  { name: 'МНК', y: 'ln_trade', fe: [], n: 25689, want: { const: [-11.283, 0.296], ln_dist: [-1.002, 0.027], cntg: [0.574, 0.185], lang: [0.802, 0.082], clny: [0.735, 0.144], ln_y: [1.19, 0.009], ln_e: [0.908, 0.01] } },
  { name: 'МНК с удалённостью', y: 'ln_trade', fe: [], n: 25689, want: { ln_dist: [-1.18, 0.031], cntg: [0.247, 0.177], lang: [0.739, 0.078], clny: [0.842, 0.15], ln_y: [1.16, 0.009], ln_e: [0.903, 0.01], ln_rem_exp: [0.972, 0.068], ln_rem_imp: [0.274, 0.06] } },
  { name: 'МНК с эффектами стран по годам', y: 'ln_trade', fe: ['it', 'jt'], n: 25689, want: { ln_dist: [-1.22, 0.038], cntg: [0.223, 0.203], lang: [0.661, 0.082], clny: [0.67, 0.149] } },
  { name: 'PPML с эффектами стран по годам', y: 'trade', fe: ['it', 'jt'], n: 28152, want: { ln_dist: [-0.841, 0.032], cntg: [0.437, 0.084], lang: [0.247, 0.078], clny: [-0.222, 0.118] } },
  { name: 'Торговые соглашения, МНК', y: 'ln_trade', fe: ['it', 'jt'], n: 25689, more: ['ln_dist', ...GEO], want: { rta: [-0.004, 0.054] } },
  { name: 'Торговые соглашения, PPML', y: 'trade', fe: ['it', 'jt'], n: 28152, more: ['ln_dist', ...GEO], want: { rta: [0.191, 0.067] } },
  { name: 'Торговые соглашения, PPML с торговлей внутри стран', y: 'trade', home: true, fe: ['it', 'jt', 'home'], n: 28566, more: ['ln_dist', ...GEO], want: { rta: [0.409, 0.07] } },
  { name: 'Торговые соглашения, PPML с эффектами пар', y: 'trade', home: true, fe: ['it', 'jt', 'pair'], n: 28482, want: { rta: [0.557, 0.108] } },
  { name: 'Торговые соглашения, ожидания', y: 'trade', home: true, fe: ['it', 'jt', 'pair'], n: 28482, want: { rta: [0.52, 0.091], lead4: [0.077, 0.098] } },
  { name: 'Торговые соглашения, запаздывание', y: 'trade', home: true, fe: ['it', 'jt', 'pair'], n: 28482, want: { rta: [0.291, 0.095], lag4: [0.414, 0.071], lag8: [0.169, 0.046], lag12: [0.119, 0.032] } },
  { name: 'Торговые соглашения и глобализация', y: 'trade', home: true, fe: ['it', 'jt', 'pair'], n: 28482, more: BORDERS, want: { rta: [0.116, 0.092], lag4: [0.288, 0.065], lag8: [0.069, 0.051], lag12: [0.002, 0.031] } },
];
/**
 * Число совпадает с напечатанным, если отличается меньше чем на единицу последнего знака. Напечатано три знака после запятой, нули в конце здесь
 * не записаны: 0.01 это 0.010. Два знака бывают только у коэффициентов больше единицы (-1.22).
 */
const printed = (x: number) => (Math.abs(x) >= 1 && (String(x).split('.')[1]?.length ?? 0) < 3 ? 0.01 : 0.001);
for (const m of BOOK) {
  const rows = Int32Array.from({ length: N }, (_, r) => r).filter((r) => (m.home || D.i[r] !== D.j[r]) && (m.y === 'trade' || D.trade[r] > 0));
  const cut = (v: Float64Array) => Float64Array.from(rows, (r) => v[r]);
  const names = [...(m.fe.length ? [] : ['const']), ...(m.more ?? []), ...Object.keys(m.want).filter((k) => k !== 'const')];
  const out = fit({
    y: cut(X[m.y]),
    x: names.map((name) => ({ name, v: name === 'const' ? new Float64Array(rows.length).fill(1) : cut(X[name]) })),
    fe: m.fe.map((name) => ({ name, id: cut(FE[name]) })),
    method: m.y === 'trade' ? 'ppml' : 'ols',
    cov: { kind: 'cluster', by: [cut(FE.pair)] },
  } as any);
  // Учебник вычитает эффекты пар из степеней свободы. Сайт, как fixest и reghdfe, этого не делает: пары вложены в кластеры
  const groups = (k: string) => new Set(cut(FE[k])).size;
  const paired = m.fe.includes('pair') ? Math.sqrt((out.n - groups('it') - groups('jt')) / (out.n - groups('it') - groups('jt') - groups('pair'))) : 1;
  const bad: Row[] = [];
  if (out.n !== m.n) bad.push(['число наблюдений', out.n, m.n]);
  for (const [name, [beta, se]] of Object.entries(m.want)) {
    const k = out.names.indexOf(name);
    if (!(Math.abs(out.beta[k] - beta) < printed(beta))) bad.push([`коэффициент ${name}`, out.beta[k], beta]);
    if (!(Math.abs(out.se[k] * paired - se) < printed(se))) bad.push([`ошибка ${name}`, out.se[k] * paired, se]);
  }
  add(`Учебник по гравитации: ${m.name}`, 1 + 2 * Object.keys(m.want).length, bad);
}

// 3. Сложность экономики ----------------------------------------------------------
const ECI: Record<string, number> = {
  DEU: 2.01, KOR: 2.23, USA: 1.51, ITA: 1.4, FRA: 1.26, GBR: 1.81, CHN: 1.47, POL: 0.71, TUR: 0.46, MEX: 1.41, THA: 0.89, MYS: 1.03, VNM: 0.35, IND: 0.45, BRA: -0.52, RUS: -0.66, BLR: 0.39, UKR: -0.1, KAZ: -0.44, UZB: -0.23,
  KGZ: 0.09, ARM: 0.11, GEO: -0.5, AZE: -0.57, MDA: -0.28, ARG: -0.41, CHL: -0.44, ZAF: -0.28, EGY: -0.24, IRN: -0.29, SAU: 0.07, AUS: -0.82, IDN: -0.24, PAK: -0.65, NGA: -1.74, PER: -1.02, COL: -0.14, MAR: -0.5, KEN: -0.43, ETH: -0.97,
};
const eci = await ask('eci', { countries: ['all'], years: [2023, 2023] });
const both = Object.keys(ECI).filter((c) => Number.isFinite(eci.get(c)?.eci));
const absent = Object.keys(ECI).filter((c) => !both.includes(c));
const order = correlation(both.map((c) => eci.get(c)!.eci), both.map((c) => ECI[c]));
add(
  'Сложность экономики: порядок стран',
  both.length,
  [
    ...(absent.length ? [[`нет стран: ${absent.join(', ')}`, null, null] as Row] : []),
    ...(order >= 0.85 ? [] : [[`порядок стран совпадает на ${order.toFixed(3)}, а должен не меньше чем на 0.85`, null, null] as Row]),
  ],
  `порядок ${order.toFixed(3)}`,
);

// 4. Слепой пересчёт ---------------------------------------------------------------
// Эти числа посчитал отдельный чат, который не открывал ни сайт, ни код: формулы он взял из статей, а где статья недоступна, по памяти.
// Там, где в литературе несколько принятых вариантов, взят тот, что описан на сайте. Верны только для того выпуска BACI, на котором посчитаны
const BLIND = JSON.parse(readFileSync(join(HERE, 'published/blind.json'), 'utf8')) as { baci: string; items: [string, any, string, string, number, string][] };
if (JSON.parse(readFileSync(join(HERE, '../data/baci.json'), 'utf8')).version === BLIND.baci)
  for (const [id, p, row, col, want, source] of BLIND.items) {
    const got = (await ask(id, p)).get(row)?.[col] ?? NaN;
    add(`Слепой пересчёт: ${INDICATOR.get(id)!.name}, ${source}`, 1, Math.abs(got - want) <= 2e-6 * Math.abs(want) ? [] : [[`${row} ${col}`, got, want]]);
  }

// 5. Известные статьи ----------------------------------------------------------------
for (const p of await papers()) add(p.what, p.lines.length, p.lines.filter((l) => !close(l)).map((l) => [l.name, l.got, l.want]));

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'published.json'), JSON.stringify(report));
console.log(`публикаций ${report.length}, не сошлось ${report.filter((r) => r.bad).length}`);
