/**
 * Законы, которые обязаны выполняться при любых данных: доли дают единицу, вывоз А в Б равен ввозу Б из А,
 * индексы не меняются от единиц измерения. Второй расчёт здесь не нужен: сайт сверяется сам с собой,
 * поэтому закон ловит и ту ошибку, которую второй расчёт мог повторить.
 *
 *   npx tsx verify/laws.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { diskStore } from '../scripts/node-store';
import { INDICATOR } from '../src/engine/catalog';
import type { Columns, Store } from '../src/engine/data/store';
import { loadGrid } from '../src/engine/data/trade';
import { runRecipe } from '../src/engine/run';

/* eslint-disable @typescript-eslint/no-explicit-any */
const OUT = resolve(import.meta.dirname, '../.verify/out');
const store = diskStore();

/** Ответ сайта: строка → столбец (год или показатель) → число */
class Table {
  rows = new Map<string, Record<string, number>>();
  constructor(o: any) {
    const names: string[] = o.columns ? o.columns.cols.map((c: any) => c.id) : o.table.axis.labels;
    const { rows, y } = o.columns ?? o.table;
    rows.forEach((r: any, n: number) => this.rows.set(r.id, Object.fromEntries(names.map((c, k) => [c || 'v', y[n * names.length + k]]))));
    this.names = names.map((c) => c || 'v');
  }
  names: string[];
  row = (id: string) => this.rows.get(id) ?? {};
  /** Единственная строка таблицы */
  get one() {
    return [...this.rows.values()][0] ?? {};
  }
  sum = (c: string, f = (x: number) => x) => [...this.rows.values()].reduce((s, r) => s + (Number.isFinite(r[c]) ? f(r[c]) : 0), 0);
}

const kept = new Map<string, Promise<Table>>();
function ask(id: string, p: any, from: Store = store): Promise<Table> {
  const make = async () => new Table(((await runRecipe(from, { v: 1, view: {}, mode: 'indicator', id, p: { ...INDICATOR.get(id)!.defaults, ...p } } as any)) as any).outcome);
  if (from !== store) return make();
  const key = JSON.stringify([id, p]);
  if (!kept.has(key)) kept.set(key, make());
  return kept.get(key)!;
}

const report: { what: string; checked: number; bad: number; worst: [string, number | null, number | null][] }[] = [];
/** Один закон. same сверяет два числа, between ставит границы */
async function law(what: string, run: (same: (where: string, a: number, b: number, scale?: number) => void, between: (where: string, x: number, lo: number, hi: number) => void) => Promise<void>) {
  const bad: [string, number | null, number | null][] = [];
  let checked = 0;
  const far = (a: number, b: number, scale: number) => Math.abs(a - b) > 1e-6 * Math.max(Math.abs(a), Math.abs(b), scale);
  try {
    await run(
      (where, a, b, scale = 0) => {
        if (Number.isNaN(a ?? NaN) && Number.isNaN(b ?? NaN)) return;
        checked++;
        if (!Number.isFinite(a) || !Number.isFinite(b) || far(a, b, scale)) bad.push([where, a ?? null, b ?? null]);
      },
      (where, x, lo, hi) => {
        if (Number.isNaN(x ?? NaN)) return;
        // Без обеих границ проверять нечего: сломанная граница это ошибка закона, а не пройденный закон
        if (Number.isNaN(lo ?? NaN) || Number.isNaN(hi ?? NaN) || lo > hi) return void bad.push([`${where}: граница не посчиталась`, lo ?? null, hi ?? null]);
        checked++;
        if (!Number.isFinite(x)) return void bad.push([`${where}: бесконечность`, null, null]);
        const room = 1e-6 * Math.max(1, Math.abs(lo), Number.isFinite(hi) ? Math.abs(hi) : 0);
        if (x < lo - room || x > hi + room) bad.push([`${where}: вне границ`, x, x < lo ? lo : hi]);
      },
    );
    if (!checked) bad.push(['закон не проверил ни одного числа', null, null]);
  } catch (e) {
    bad.push([`закон не посчитался: ${(e as Error).message}`.slice(0, 200), null, null]);
  }
  report.push({ what, checked, bad: bad.length, worst: bad.slice(0, 3) });
}

const WIDE = ['RUS', 'KAZ', 'KGZ', 'CHN', 'DEU', 'BRA']; // и страны с полными данными, и страны, по которым на сайте только часть
const FOCUS = ['RUS', 'KAZ', 'KGZ', 'UZB', 'CHN'];
const years = [2012, 2024];
const Y = Array.from({ length: 13 }, (_, k) => String(2012 + k));
const one = (c: string) => [c];

await law('Торговля по партнёрам и по товарам складывается в общий итог', async (same) => {
  for (const c of WIDE)
    for (const flow of ['x', 'm']) {
      const all = (await ask('trade', { countries: one(c), years, flow })).one;
      for (const cut of [{ by: 'partner' }, { by: 'product', level: 2 }, { by: 'product', level: 4 }, ...(FOCUS.includes(c) ? [{ by: 'product', level: 6 }] : [])]) {
        const t = await ask('trade', { countries: one(c), years, flow, ...cut });
        for (const y of Y) same(`${c} ${flow} ${JSON.stringify(cut)} ${y}`, t.sum(y), all[y]);
      }
    }
});

await law('Союз одной строкой равен сумме стран, а без партнёра остаётся остальное', async (same) => {
  const members = { 'u:eaeu': ['ARM', 'BLR', 'KAZ', 'KGZ', 'RUS'], 'u:brics': ['BRA', 'RUS', 'IND', 'CHN', 'ZAF', 'EGY', 'ETH', 'IRN', 'ARE', 'IDN'] };
  for (const c of ['DEU', 'KAZ', 'CHN'])
    for (const flow of ['x', 'm'] as const) {
      const each = await ask('trade', { countries: one(c), years, flow, by: 'partner' });
      // Казахстан назван отдельно, Россия есть в обоих союзах: ни одна поставка не должна попасть в две строки
      const t = await ask('trade', { countries: one(c), years, flow, by: 'partner', partners: ['KAZ', 'u:brics', 'u:eaeu'] });
      const small = members['u:eaeu'].filter((x) => x !== 'KAZ');
      const parts: [string, string[]][] = [['KAZ', ['KAZ']], ['u:eaeu', small], ['u:brics', members['u:brics'].filter((x) => !small.includes(x))]];
      for (const [row, who] of parts) if (row !== c) for (const y of Y) same(`${c} ${flow} ${row} ${y}`, t.row(row)[y] ?? 0, who.reduce((sum, x) => sum + (each.row(x)[y] || 0), 0));
      const grid = (without?: [string, string][]) => loadGrid(store, { reporter: c, flow, years: [2012, 2024], by: 'total', without });
      const [all, rest] = await Promise.all([grid(), grid([[c, 'USA'], ['JPN', c], ['USA', 'JPN']])]);
      for (const [n, y] of Y.entries()) same(`${c} ${flow} без США и Японии ${y}`, rest.y[n], all.y[n] - each.row('USA')[y] - each.row('JPN')[y]);
    }
});

await law('Оборот это вывоз плюс ввоз, сальдо это вывоз минус ввоз, покрытие это их отношение', async (same) => {
  for (const c of WIDE) {
    const [x, m, s, b] = await Promise.all(['x', 'm', 'turnover', 'balance'].map(async (flow) => (await ask('trade', { countries: one(c), years, flow })).one));
    const cover = (await ask('coverage', { countries: one(c), years })).one;
    const [open, gap] = [(await ask('openness', { countries: one(c), years, flow: 'turnover' })).one, (await ask('balance-gdp', { countries: one(c), years })).one];
    for (const y of Y) {
      same(`${c} оборот ${y}`, s[y], x[y] + m[y]);
      same(`${c} сальдо ${y}`, b[y], x[y] - m[y], s[y]);
      same(`${c} покрытие ${y}`, cover[y], x[y] / m[y]);
      same(`${c} сальдо к обороту ${y}`, gap[y] / open[y], b[y] / s[y], 1);
    }
  }
});

await law('Вывоз А в Б равен ввозу Б из А', async (same) => {
  for (const [a, b] of [['RUS', 'CHN'], ['KAZ', 'DEU'], ['BRA', 'USA'], ['KGZ', 'UZB'], ['RUS', 'KAZ']]) {
    const x = (await ask('trade', { countries: [a], partners: [b], flow: 'x', years })).one;
    const m = (await ask('trade', { countries: [b], partners: [a], flow: 'm', years })).one;
    for (const y of Y) same(`${a} и ${b} ${y}`, x[y], m[y]);
  }
});

await law('Мировой вывоз равен мировому ввозу', async (same) => {
  for (const good of ['1001', '2709', '8517', '87']) {
    const [x, m] = await Promise.all(['x', 'm'].map((flow) => ask('leaders', { products: [good], flow, years: [2022, 2022] })));
    same(`товар ${good}`, x.sum('2022'), m.sum('2022'));
  }
});

await law('Доли дают единицу', async (same) => {
  for (const c of WIDE)
    for (const flow of ['x', 'm'])
      for (const cut of [{ by: 'partner' }, { by: 'product', level: 2 }]) {
        const t = await ask('structure', { countries: one(c), years, flow, ...cut });
        for (const y of Y) same(`структура ${c} ${flow} ${cut.by} ${y}`, t.sum(y), 1);
      }
  for (const c of WIDE)
    for (const [id, variant] of [['tech', 'five'], ['tech', 'ten'], ['bec', 'share']]) {
      const t = await ask(id, { countries: one(c), years, variant });
      for (const y of Y) same(`${id} ${variant} ${c} ${y}`, t.sum(y), 1);
    }
  const world = await ask('leaders', { products: ['1001'], variant: 'share', years: [2024, 2024] });
  same('лидеры, пшеница', world.sum('2024'), 1);
});

await law('Прирост, индекс и вклады описывают один и тот же рост', async (same) => {
  for (const c of WIDE)
    for (const flow of ['x', 'm']) {
      const base = { countries: one(c), years, flow };
      const [t, g, i, k, a] = await Promise.all([ask('trade', base), ask('growth', base), ask('index', { ...base, by: 'total', partners: [], base: 2015 }), ask('contribution', { ...base, by: 'product', level: 2 }), ask('cagr', { ...base, by: 'total' })]);
      for (const [n, y] of Y.entries()) {
        same(`${c} ${flow} индекс ${y}`, i.one[y], (t.one[y] / t.one['2015']) * 100);
        if (!n) continue;
        const rise = (t.one[y] / t.one[Y[n - 1]] - 1) * 100;
        same(`${c} ${flow} прирост ${y}`, g.one[y], rise, 100);
        same(`${c} ${flow} вклады ${y}`, k.sum(y), rise, 100);
      }
      same(`${c} ${flow} средний темп`, (1 + a.one.v / 100) ** 12, t.one['2024'] / t.one['2012']);
    }
});

await law('Выявленные преимущества: разные виды одного показателя согласованы', async (same) => {
  for (const c of WIDE)
    for (const level of [2, 4]) {
      const p = { countries: one(c), years, level };
      const [r, s, n, a, count, un, kr] = await Promise.all([ask('rca', p), ask('rsca', p), ask('nrca', p), ask('arca', p), ask('rca-count', p), ask('krugman', { ...p, variant: 'unctad' }), ask('krugman', { ...p, variant: 'krugman' })]);
      for (const y of Y) {
        same(`${c} ${level} сумма NRCA ${y}`, n.sum(y), 0, n.sum(y, Math.abs));
        same(`${c} ${level} сумма ARCA ${y}`, a.sum(y), 0, a.sum(y, Math.abs));
        same(`${c} ${level} число преимуществ ${y}`, count.one[y], r.sum(y, (x) => Number(x >= 1)));
        same(`${c} ${level} индекс Кругмана ${y}`, kr.one[y], a.sum(y, Math.abs) / 100);
        same(`${c} ${level} половина индекса Кругмана ${y}`, un.one[y], kr.one[y] / 2);
      }
      for (const [id, row] of r.rows) same(`${c} RSCA ${id}`, s.row(id)['2020'], (row['2020'] - 1) / (row['2020'] + 1), 1);
    }
  for (const c of WIDE) {
    const p = { countries: one(c), years, level: 2 };
    const t = await ask('lafay', { ...p, variant: 'lafay' });
    for (const y of Y) same(`${c} индекс Лафея ${y}`, t.sum(y), 0, t.sum(y, Math.abs));
    const [rta, rxa, rc] = await Promise.all(['rta', 'rxa', 'rc'].map((variant) => ask('vollrath', { ...p, variant })));
    for (const [id, row] of rc.rows) if (Number.isFinite(row['2019'])) same(`${c} Воллрат ${id}`, rta.row(id)['2019'], rxa.row(id)['2019'] * (1 - Math.exp(-row['2019'])), rxa.row(id)['2019']);
  }
});

await law('Концентрация: HHI, энтропия, Джини, Тейл согласованы и не выходят из границ', async (same, between) => {
  for (const c of WIDE)
    for (const [flow, by] of [['m', 'partner'], ['x', 'product']]) {
      const p = { countries: one(c), years, flow, by, level: 2 };
      const get = async (id: string, more = {}) => (await ask(id, { ...p, ...more })).one;
      const s = await ask('structure', p);
      const [hhi, norm, eff, n, h, he, cr3, cr5, g, th] = await Promise.all([get('hhi', { variant: 'hhi' }), get('hhi', { variant: 'norm' }), get('hhi', { variant: 'eff' }), get('count'), get('entropy', { variant: 'h' }), get('entropy', { variant: 'eff' }), get('cr', { n: 3 }), get('cr', { n: 5 }), get('gini'), get('theil')]);
      for (const y of Y) {
        const at = `${c} ${flow} ${by} ${y}`;
        same(`HHI ${at}`, hhi[y], 1e4 * s.sum(y, (x) => x * x));
        same(`HHI, эффективное число ${at}`, eff[y], 1e4 / hhi[y]);
        between(`нормированный HHI ${at}`, norm[y], 0, hhi[y]);
        between(`HHI ${at}`, hhi[y], 1e4 / n[y], 1e4);
        same(`энтропия ${at}`, h[y], -s.sum(y, (x) => (x > 0 ? x * Math.log(x) : 0)));
        same(`энтропия, эффективное число ${at}`, he[y], Math.exp(h[y]));
        between(`эффективные числа ${at}`, he[y], eff[y], n[y]);
        between(`три крупнейших ${at}`, cr3[y], 0, cr5[y]);
        between(`пять крупнейших ${at}`, cr5[y], cr3[y], 100);
        between(`Джини ${at}`, g[y], 0, 1);
        between(`Тейл ${at}`, th[y], 0, Math.log(1300));
      }
    }
  for (const c of FOCUS) {
    const [parts, total] = await Promise.all(['parts', 'total'].map((variant) => ask('theil-parts', { countries: one(c), years, level: 6, variant })));
    for (const y of Y) same(`Тейл, две части ${c} ${y}`, parts.sum(y), total.one[y]);
  }
});

await law('Разложения складываются обратно в целое', async (same, between) => {
  const [e, i, g] = await Promise.all(['ext', 'int', 'growth'].map((variant) => ask('margins', { countries: FOCUS, years, level: 6, variant })));
  const all = await ask('trade', { countries: FOCUS, years, flow: 'x' });
  for (const c of FOCUS) {
    for (const y of Y) {
      between(`широта ${c} ${y}`, e.row(c)[y], 0, 1);
      between(`глубина ${c} ${y}`, i.row(c)[y], 0, Infinity);
    }
    const r = g.row(c);
    same(`рост доли ${c}`, 1 + r.share, (1 + r.dext) * (1 + r.dint));
  }
  for (const c of ['KAZ', 'CHN', 'KGZ'])
    for (const variant of ['world', 'rivals']) {
      const t = await ask('cms', { countries: one(c), by: 'total', years: [2019, 2024], variant });
      for (const col of ['usd', 'pct', 'part']) same(`источники роста ${c} ${variant} ${col}`, t.sum(col) - t.row('total')[col], t.row('total')[col]);
      between(`прирост ${c}`, t.row('total').usd / (all.row(c)['2024'] - all.row(c)['2019']), 0.9, 1.1);
    }
  for (const [a, b] of [['KAZ', 'RUS'], ['CHN', 'RUS'], ['UZB', 'KAZ']]) {
    const p = { countries: one(a), partner: b, years };
    const [parts, whole, gl] = await Promise.all([ask('iit', { ...p, by: 'total', variant: 'parts' }), ask('iit', { ...p, by: 'total', variant: 'gl' }), ask('gl', { ...p, by: 'total', level: 6, variant: 'plain' })]);
    for (const y of Y) {
      same(`внутриотраслевая торговля ${a} и ${b} ${y}`, parts.sum(y), whole.one[y]);
      same(`индекс Грубеля и Ллойда ${a} и ${b} ${y}`, whole.one[y], gl.one[y]);
      between(`индекс Грубеля и Ллойда ${a} и ${b} ${y}`, gl.one[y], 0, 1);
    }
  }
  for (const c of WIDE) {
    const [whole, ...parts] = await Promise.all(['all', 'fuels', 'ores', 'gold', 'food', 'agri'].map(async (variant) => (await ask('commodity', { countries: one(c), years, variant })).one));
    for (const y of Y) same(`сырьё ${c} ${y}`, parts.reduce((s, x) => s + x[y], 0), whole[y]);
  }
});

await law('Цена, умноженная на количество, даёт стоимость', async (same) => {
  for (const c of FOCUS) {
    const p = { countries: one(c), years, cut: 5 };
    const of = async (id: string, flow: string, variant?: string) => (await ask(id, { ...p, flow, ...(variant ? { variant } : {}) })).one;
    for (const flow of ['x', 'm']) {
      const [F, L, P, q, t] = await Promise.all([of('price-index', flow, 'F'), of('price-index', flow, 'L'), of('price-index', flow, 'P'), of('volume-index', flow), of('trade', flow)]);
      for (const y of Y) {
        same(`${c} ${flow} стоимость ${y}`, (F[y] * q[y]) / 100, (t[y] / t['2012']) * 100);
        same(`${c} ${flow} Фишер ${y}`, F[y], Math.sqrt(L[y] * P[y]));
      }
    }
    const [x, m, tot] = await Promise.all([of('price-index', 'x', 'F'), of('price-index', 'm', 'F'), of('tot', 'x', 'price')]);
    for (const y of Y) same(`${c} условия торговли ${y}`, tot[y], (x[y] / m[y]) * 100);
  }
});

await law('Показатели для пары стран не зависят от порядка стран', async (same, between) => {
  for (const [a, b] of [['KAZ', 'RUS'], ['CHN', 'DEU'], ['BRA', 'USA']]) {
    const [p, q] = await Promise.all([[a, b], [b, a]].map(async ([c, partner]) => (await ask('fk', { countries: one(c), partner, years, level: 4 })).one));
    const fit = (await ask('complementarity', { countries: one(a), partner: b, years, level: 4 })).one;
    for (const y of Y) {
      same(`сходство вывоза ${a} и ${b} ${y}`, p[y], q[y]);
      between(`сходство вывоза ${a} и ${b} ${y}`, p[y], 0, 100);
      between(`взаимодополняемость ${a} и ${b} ${y}`, fit[y], 0, 100);
    }
  }
  for (const [a, b] of [['KAZ', 'CHN'], ['RUS', 'KAZ']]) {
    const [p, q] = await Promise.all([[a, b], [b, a]].map(async ([c, partner]) => (await ask('trade-costs', { countries: one(c), partner, years, variant: 'mid' })).one));
    for (const y of Y) same(`издержки торговли ${a} и ${b} ${y}`, p[y], q[y]);
  }
});

await law('Сложность, сеть и выживаемость: свойства из определений', async (same, between) => {
  const e = await ask('eci', { countries: ['all'], years: [2022, 2022] });
  same('средняя сложность экономик', e.sum('eci') / e.rows.size, 0, 1);
  same('разброс сложности экономик', e.sum('eci', (x) => x * x) / e.rows.size, 1);
  const n = await ask('network', { countries: ['all'], years: [2012, 2015] });
  between('сумма PageRank', n.sum('pr'), 0.5, 1);
  between('сумма долей в сети', n.sum('part'), 0.5, 1);
  const s = [...(await ask('survival', { countries: ['KGZ'], years, flow: 'x', n: 10 })).rows.values()];
  s.forEach((r, k) => {
    between(`доля выживших, год ${k + 1}`, r.alive, r.lo, r.hi);
    if (k) between(`доля выживших не растёт, год ${k + 1}`, r.alive, 0, s[k - 1].alive);
  });
});

await law('Доля, индекс или темп не меняются от единиц: вся торговля в восемь раз больше', async (same) => {
  // Восемь это степень двойки: такое умножение не меняет ни одного знака и потому не прячется в округлении
  const MONEY = new Set(['v', 'x', 'm', 'w', 'u']);
  const more: Store = {
    ...store,
    parquet: async (path) => {
      const c = await store.parquet(path);
      if (!path.startsWith('baci/')) return c;
      return Object.fromEntries(Object.entries(c).map(([name, v]) => [name, MONEY.has(name) ? Float64Array.from(v, (x) => x * 8) : v])) as Columns;
    },
  };
  const FREE = `share structure goods-share world-share ntb growth index cagr contribution coverage shift tech hightech commodity bec instability rca rsca nrca arca rca-count vollrath lafay krugman rca-market
    hhi cr theil gini entropy count theil-parts fk complementarity intensity regional-share introversion orientation distance gl miit iit margins price-index volume-index price-volume tot price-gap mutual`.split(/\s+/);
  for (const id of FREE) {
    const [a, b] = await Promise.all([ask(id, {}), ask(id, {}, more)]);
    const top = Math.max(...[...a.rows.values()].flatMap((r) => Object.values(r).filter(Number.isFinite).map(Math.abs)));
    for (const [row, r] of a.rows) for (const c of a.names) same(`${id} ${row} ${c}`, b.row(row)[c], r[c], top);
  }
  for (const id of ['trade', 'openness', 'percapita', 'balance-gdp', 'unit-value', 'potential']) {
    const [a, b] = await Promise.all([ask(id, {}), ask(id, {}, more)]);
    for (const [row, r] of a.rows) for (const c of a.names) same(`${id} ${row} ${c}`, b.row(row)[c], r[c] * 8);
  }
});

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'laws.json'), JSON.stringify(report));
for (const r of report) if (r.bad) console.log(r.what, r.checked, r.bad, JSON.stringify(r.worst));
console.log(`законов ${report.length}, сравнений ${report.reduce((s, r) => s + r.checked, 0)}, нарушено ${report.filter((r) => r.bad).length}`);
