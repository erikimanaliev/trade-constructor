import type { ExportMatrix } from '../../calc/complexity';
import { prody as prodyOf } from '../../calc/prody';
import { knownAt, loadWorldYear, RULE, type ComplexYear, type Macro } from '../../calc/worldyear';
import { width, yearAxis } from '../../data/grid';
import { NotAvailable, type Store } from '../../data/store';
import { loadGrid } from '../../data/trade';
import { count, fmt, NBSP } from '../../format';
import { frac, id, op, paren, row, sub, sum } from '../../formula';
import { BY_CODE, countryLabel, expandCountries, productLabel } from '../../refs';
import { notSameFor, sameFor } from '../../say';
import { USD } from '../../unit';
import { blindFor, unevenYears } from '../../unseen';
import type { Indicator } from '../types';
import type { Note } from '../../outcome';
import { cell, columnsOf, COUNT, during, fourDigits, info, listed, mirrored, pct, PPP, preliminary, SHARE, span, warn } from './common';

const INCOME = 'wb/NY.GDP.PCAP.PP.KD.json';
const RULES = `Берём страны, где живёт не меньше ${fmt(RULE.people / 1e6, 0)}${NBSP}млн человек, экспорт не меньше ${fmt(RULE.exports / 1e6, 0)}${NBSP}млрд долларов и Всемирный банк знает ВВП на душу по ППС.`;
const heading = (k: number) => String(k).padStart(4, '0');

interface Basket {
  w: ComplexYear;
  /** at: за какой год взят доход. Если за нужный его нет, это последний известный */
  countries: { iso: string; code: number; income: number; at: number; total: number; expy: number }[];
  /** Какую часть PRODY товара дают страны с доходом за более ранний год */
  late: Map<number, { part: number; who: string[] }>;
  prody: Map<number, number>;
}

/** PRODY всех товаров и EXPY всех стран за год. Товары берём все, без порога по мировому экспорту. */
async function basket(store: Store, year: number): Promise<Basket> {
  const [w, income] = await Promise.all([loadWorldYear(store, year), store.json<Macro>(INCOME)]);
  const np = w.all.products.length;
  const use = w.big.flatMap((i) => {
    const code = w.all.countries[i];
    const iso = BY_CODE.get(code)?.i ?? '';
    const at = knownAt(income, iso, year);
    const y = at === null ? NaN : income.v[iso][at - income.from]!;
    return y > 0 ? [{ i, iso, code, income: y, at: at!, total: w.total[i] }] : [];
  });
  const m: ExportMatrix = { countries: use.map((u) => u.code), products: w.all.products, x: new Float64Array(use.length * np) };
  use.forEach((u, n) => m.x.set(w.all.x.subarray(u.i * np, (u.i + 1) * np), n * np));
  const late: Basket['late'] = new Map();
  if (use.some((u) => u.at < year))
    w.all.products.forEach((k, p) => {
      // Вес страны в PRODY это доля товара в её экспорте, делённая на сумму таких долей
      const part = use.map((u, n) => ({ u, s: m.x[n * np + p] / u.total }));
      const all = part.reduce((s, x) => s + x.s, 0);
      const old = part.filter((x) => x.u.at < year && x.s > 0).sort((a, b) => b.s - a.s);
      if (all && old.length) late.set(k, { part: old.reduce((s, x) => s + x.s, 0) / all, who: old.map((x) => x.u.iso) });
    });
  const r = prodyOf(m, Float64Array.from(use, (u) => u.income));
  return {
    w,
    countries: use.map((u, n) => ({ iso: u.iso, code: u.code, income: u.income, at: u.at, total: u.total, expy: r.expy[n] })),
    late,
    prody: new Map(w.all.products.flatMap((k, p) => (Number.isNaN(r.prody[p]) ? [] : [[k, r.prody[p]] as const]))),
  };
}

/** Доход за более ранний год: называем страну и год, иначе число выглядит как доход выбранного года. */
function carried(b: Basket, year: number, shown: (iso: string) => boolean): Note[] {
  const list = b.countries.filter((c) => c.at < year && shown(c.iso));
  if (!list.length) return [];
  return [warn('Доход взят за более ранний год', `За ${year} год ВВП на душу по ППС у Всемирного банка ещё нет, поэтому взят последний известный: ${listed(list.map((c) => `${countryLabel(c.iso)} (${c.at})`), 8)}. Цены те же, 2021 года, но сам доход за это время мог измениться.`)];
}

/** Прямая ln EXPY = a + b·ln дохода по всем странам: сколько обычно «стоит» набор экспорта при таком доходе. */
function usual(list: { income: number; expy: number }[]): (income: number) => number {
  const x = list.map((c) => Math.log(c.income));
  const y = list.map((c) => Math.log(c.expy));
  const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const [mx, my] = [avg(x), avg(y)];
  const b = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / x.reduce((s, v) => s + (v - mx) ** 2, 0);
  return (income) => Math.exp(my + b * (Math.log(income) - mx));
}

const PRODY = sub(id('PRODY'), id('k'));
const share = (c: string) => frac(sub(id('x'), row(id(c), id('k'))), sub(id('X'), id(c)));
const WHERE: [string, string][] = [
  ['x_ck', 'экспорт товара k из страны c'],
  ['X_c', 'весь экспорт страны c'],
  ['Y_c', 'ВВП на душу населения страны c по паритету покупательной способности, доллары 2021 года. Если за нужный год его нет, взят последний известный'],
  ['PRODY_k', 'доход, который обычно стоит за товаром k: среднее Y с весами из долей товара в экспорте стран'],
];
const FORMULA = row(
  sub(id('EXPY'), id('c')),
  op('='),
  sum(id('k'), row(share('c'), op('·'), PRODY)),
  op(','),
  PRODY,
  op('='),
  sum(id('c'), row(frac(share('c'), sum(id('d'), share('d'))), op('·'), sub(id('Y'), id('c')))),
);

export const expy: Indicator = {
  id: 'expy',
  group: 'complexity',
  name: 'Уровень дохода экспортной корзины (EXPY)',
  short: 'На экспорт каких стран, богатых или бедных, похож экспорт страны',
  aka: ['EXPY', 'Hausmann Hwang Rodrik', 'what you export matters', 'технологичность экспорта', 'export sophistication', 'доходность экспорта'],
  what: 'Каждому товару приписывают доход стран, которые его обычно вывозят. Среднее по товарам страны и есть EXPY. Если он выше собственного дохода страны, она продаёт то, что обычно продают более богатые.',
  when: 'Когда сравнивают качество экспорта стран с их уровнем дохода. Авторы метода показали, что страны, у которых EXPY высок для своего дохода, потом росли быстрее.',
  limits: [
    'Товар оценивается по тем, кто его вывозит, а не по технологии. У нефти PRODY высокий, потому что её вывозят и богатые страны.',
    'Сборка из чужих деталей и реэкспорт поднимают показатель, хотя добавленной стоимости в стране мало.',
    'Показатель растёт и вместе с доходом стран мира, поэтому за разные годы сравнивайте отношение к ожидаемому, а не сами доллары.',
  ],
  refs: ['hausmann2007'],
  formula: FORMULA,
  where: [...WHERE, ['EXPY_c', 'средний PRODY товаров страны с весами из долей в её экспорте']],
  controls: [
    { k: 'countries', step: 'data', label: 'Какие страны показать', max: 230, unions: false, all: true },
    { k: 'years', step: 'filter', single: true },
  ],
  defaults: { countries: ['g:exussr', 'CHN', 'TUR', 'IND', 'IRN', 'VNM', 'POL', 'DEU', 'JPN', 'USA'], years: [2024, 2024] },
  chart: 'scatter',
  sources: ['baci', 'wb'],
  title: (p) => `Экспорт и доход: на чей экспорт похож экспорт стран ${during([p.years[1], p.years[1]])}`,
  async compute(store, p) {
    const year = p.years[1];
    const b = await basket(store, year);
    const line = usual(b.countries);
    const place = new Map([...b.countries].sort((x, y) => y.expy - x.expy).map((c, n) => [c.iso, n + 1]));
    const chosen = expandCountries(p.countries);
    const want = p.countries.includes('all') ? null : new Set(chosen);
    const list = b.countries.filter((c) => !want || want.has(c.iso));
    if (!list.length) throw new NotAvailable('Ни одна из выбранных стран не попала в расчёт.', RULES);
    const lost = want ? chosen.filter((i) => !b.countries.some((c) => c.iso === i)) : [];
    return {
      columns: columnsOf(
        list,
        (c) => ({ id: c.iso, label: countryLabel(c.iso), country: c.iso }),
        [
          { id: 'expy', label: 'EXPY', unit: PPP, what: 'Средний доход стран, которые вывозят такие же товары', get: (c) => c.expy },
          { id: 'rank', label: `Место из ${b.countries.length}`, unit: COUNT, get: (c) => place.get(c.iso)! },
          { id: 'income', label: 'ВВП на душу по ППС', unit: PPP, get: (c) => c.income },
          { id: 'gap', label: 'К обычному при таком доходе', unit: SHARE, what: 'На сколько EXPY выше или ниже линии, которая связывает доход и EXPY всех стран', get: (c) => c.expy / line(c.income) - 1 },
          { id: 'x', label: 'Экспорт', unit: USD, get: (c) => c.total },
        ],
        'expy',
        { scatter: { x: 'income', y: 'expy', size: 'x' }, ...(list.some((c) => c.at < year) ? { texts: [{ id: 'at', label: 'Год дохода', get: (c) => String(c.at) }] } : {}) },
      ),
      blind: await blindFor(store, list.map((c) => c.iso), year),
      notes: [
        ...(await preliminary(store, year)),
        ...(await mirrored(store, list.map((c) => c.iso), [year, year])),
        ...carried(b, year, (iso) => list.some((c) => c.iso === iso)),
        ...(lost.length ? [info('Не все страны попали в расчёт', `${RULES} Поэтому здесь нет: ${listed(lost.map((i) => countryLabel(i)), 8)}.`)] : []),
      ],
      records: b.w.records,
      steps: {
        data: { text: `BACI, ${year} год: ${count(b.w.records, 'запись', 'записи', 'записей')} «страна и товар». ВВП на душу из данных Всемирного банка` },
        filter: { text: `В расчёте ${count(b.countries.length, 'страна', 'страны', 'стран')} и ${count(b.prody.size, 'товар', 'товара', 'товаров')} из четырёх знаков` },
        calc: { text: 'Сначала доход каждого товара по всем странам, потом среднее по экспорту каждой страны' },
      },
    };
  },
  say({ columns: c }) {
    if (!c?.rows.length) return [];
    const n = c.rows.length;
    const by = [...c.rows.keys()].sort((a, b) => cell(c, b, 'gap') - cell(c, a, 'gap'));
    const tell = (i: number) => `${countryLabel(c.rows[i].id, 'g')} (${fmt(cell(c, i, 'expy'), 0)}${NBSP}$)`;
    if (n === 1) return [`EXPY ${countryLabel(c.rows[0].id, 'g')} ${fmt(cell(c, 0, 'expy'), 0)}${NBSP}$ при собственном доходе ${fmt(cell(c, 0, 'income'), 0)}${NBSP}$ на человека.`];
    const over = (i: number) => {
      const g = cell(c, i, 'gap');
      return `на ${pct(Math.abs(g))} ${g < 0 ? 'ниже' : 'выше'}`;
    };
    return [
      `Самая «богатая» корзина из выбранных у ${tell(0)}, самая «бедная» у ${tell(n - 1)}.`,
      cell(c, by[0], 'gap') <= 0
        ? `У всех выбранных корзина не богаче, чем обычно у стран того же дохода. Ближе всех к обычному уровню ${c.rows[by[0]].label}: EXPY ${over(by[0])}. Дальше всех ${c.rows[by[n - 1]].label}: ${over(by[n - 1])}.`
        : cell(c, by[n - 1], 'gap') >= 0
          ? `У всех выбранных корзина не беднее, чем обычно у стран того же дохода. Дальше всех от обычного уровня ${c.rows[by[0]].label}: EXPY ${over(by[0])}. Ближе всех ${c.rows[by[n - 1]].label}: ${over(by[n - 1])}.`
          : `Если сравнивать со странами того же дохода, выше всех над обычным уровнем ${c.rows[by[0]].label}: EXPY ${over(by[0])}. Ниже всех ${c.rows[by[n - 1]].label}: ${over(by[n - 1])}.`,
    ];
  },
};

export const expyYears: Indicator = {
  ...expy,
  id: 'expy-years',
  name: 'Уровень дохода экспортной корзины по годам',
  short: 'Богатеет ли набор экспорта: EXPY по годам при неизменной оценке товаров',
  limits: expy.limits.slice(0, 2),
  what: 'Каждый товар оценён один раз, по доходам стран-экспортёров в базовом году. Поэтому линия меняется только тогда, когда страна меняет набор товаров, а не потому, что мир стал богаче.',
  when: 'Когда важно, сдвигается ли экспорт страны к товарам, которые вывозят богатые страны, или обратно к сырью.',
  controls: [
    { k: 'countries', step: 'data', label: 'Страны', max: 10, unions: false },
    { k: 'years', step: 'filter', min: 2 },
    { k: 'base', step: 'calc', label: 'Год, по которому оценены товары', min: 2012, max: 2024, hint: 'Доход каждого товара считается один раз, за этот год' },
  ],
  defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM', 'CHN'], years: [2012, 2024], base: 2019 },
  chart: 'line',
  title: (p) => `Уровень дохода экспортной корзины, ${span(p.years)}`,
  async compute(store, p) {
    const base = p.base ?? p.years[1];
    const b = await basket(store, base);
    const chosen = expandCountries(p.countries);
    const grids = await Promise.all(chosen.map((iso) => loadGrid(store, { reporter: iso, flow: 'x', years: p.years, by: 'product', level: 4 })));
    const [from, to] = p.years;
    const size = to - from + 1;
    const y = new Float64Array(chosen.length * size).fill(NaN);
    grids.forEach((g, n) => {
      const w = width(g);
      for (let t = 0; t < size; t++) {
        let all = 0;
        let s = 0;
        g.items.forEach((it, i) => {
          const v = g.y[i * w + t];
          const price = b.prody.get(Number(it.id));
          if (v > 0 && price) [all, s] = [all + v, s + v * price];
        });
        if (all) y[n * size + t] = s / all;
      }
    });
    return {
      table: { axis: yearAxis(from, to), dim: 'country', rows: chosen.map((iso) => ({ id: iso, label: countryLabel(iso), country: iso })), y, unit: PPP },
      broken: await unevenYears(store, chosen, p.years, {}),
      notes: [...(await preliminary(store, to)), ...(await mirrored(store, chosen, p.years)), ...carried(b, base, () => true)],
      records: b.w.records + grids.reduce((s, g) => s + g.rows, 0),
      steps: {
        data: { text: `Экспорт ${count(chosen.length, 'страны', 'стран', 'стран')} по товарам за ${span(p.years)} и мировая торговля за ${base} год` },
        filter: { text: `${count(b.prody.size, 'товар', 'товара', 'товаров')} из четырёх знаков, ${count(b.countries.length, 'страна', 'страны', 'стран')} для оценки товаров` },
        calc: { text: `Доход товаров взят за ${base} год и дальше не меняется` },
      },
    };
  },
  say({ table: t, broken }, p) {
    if (!t) return [];
    const w = t.axis.labels.length;
    const all = t.rows.map((r, n) => ({ r, a: t.y[n * w], b: t.y[(n + 1) * w - 1] })).filter((x) => x.a > 0 && x.b > 0);
    const d = all.filter((x) => sameFor(broken, x.r.id, ...p.years));
    if (!d.length) return [...(all.length === 1 ? [`EXPY ${countryLabel(all[0].r.id, 'g')} в ${p.years[1]} году ${fmt(all[0].b, 0)}${NBSP}$.`] : []), ...notSameFor(broken)];
    const told = notSameFor(broken, d.map((x) => x.r.id));
    d.sort((x, z) => z.b / z.a - x.b / x.a);
    const tell = (x: (typeof d)[0]) => `${countryLabel(x.r.id, 'g')}: ${fmt(x.a, 0)}${NBSP}$ в ${p.years[0]} году и ${fmt(x.b, 0)}${NBSP}$ в ${p.years[1]}`;
    const same = (x: (typeof d)[0]) => fmt(x.a, 0) === fmt(x.b, 0);
    if (d.length > 1 && same(d[0]) && same(d[d.length - 1])) return ['Уровень корзины у всех выбранных стран не изменился.', ...told];
    return [...(d.length === 1 ? [`EXPY ${tell(d[0])}.`] : [`${d[0].b > d[0].a ? 'Сильнее всех корзина сдвинулась к «богатым» товарам' : 'Ни у кого корзина не сдвинулась к «богатым» товарам, меньше всего снизилась'} у ${tell(d[0])}.`, `На другом конце ${tell(d[d.length - 1])}.`]), ...told];
  },
};

/** Товары, цену которых заметно определяет доход, взятый за более ранний год */
function leaning(b: Basket, year: number, list: number[]): Note[] {
  const hit = list.flatMap((k) => ((l) => (l && l.part >= 0.1 ? [{ k, ...l }] : []))(b.late.get(k))).sort((x, y) => y.part - x.part);
  if (!hit.length) return [];
  const at = new Map(b.countries.map((c) => [c.iso, c.at]));
  return [
    warn(
      'Доход взят за более ранний год',
      `За ${year} год ВВП на душу по ППС есть не у всех стран, взят последний известный. Заметно на нём держатся: ${listed(hit.map((x) => `${productLabel(heading(x.k))} (${countryLabel(x.who[0])}, доход за ${at.get(x.who[0])} год, ${pct(x.part, 0)} веса)`), 3)}. Если доход этих стран изменился, PRODY таких товаров тоже другой.`,
    ),
  ];
}

export const prody: Indicator = {
  id: 'prody',
  group: 'complexity',
  name: 'Доход, который стоит за товаром (PRODY)',
  short: 'Богатые или бедные страны обычно вывозят этот товар',
  aka: ['PRODY', 'Hausmann Hwang Rodrik', 'доходность товара', 'sophistication', 'технологичность товара'],
  what: 'Средний ВВП на душу стран, которые вывозят товар. Больше весят страны, для которых товар важен. Высокий PRODY у того, что продают богатые страны, низкий у того, что продают бедные.',
  when: 'Когда нужно разложить товары по «уровню» без ручной классификации или понять, за счёт чего вырос EXPY страны.',
  limits: [
    'Уровень товара выведен из дохода стран, а не из технологии производства.',
    'Маленькая страна, у которой товар занимает большую долю экспорта, сильно влияет на его PRODY.',
    'Позиция из четырёх знаков смешивает дешёвые и дорогие разновидности.',
  ],
  refs: ['hausmann2007'],
  formula: row(PRODY, op('='), sum(id('c'), row(frac(share('c'), sum(id('d'), paren(share('d')))), op('·'), sub(id('Y'), id('c'))))),
  where: WHERE,
  controls: [
    { k: 'years', step: 'filter', single: true },
    { k: 'products', step: 'filter' },
  ],
  defaults: { countries: [], years: [2024, 2024], products: [] },
  chart: 'bar',
  sources: ['baci', 'wb'],
  title: (p) => `Доход, который стоит за товарами, ${during([p.years[1], p.years[1]])}`,
  async compute(store, p) {
    const year = p.years[1];
    const b = await basket(store, year);
    const f = fourDigits(p);
    const world = new Map(b.w.all.products.map((k, i) => [k, b.w.world[i]]));
    const place = new Map([...b.prody].sort((x, y) => y[1] - x[1]).map(([k], n) => [k, n + 1]));
    const list = [...b.prody.keys()].filter((k) => f.test(k * 100 + 1));
    if (!list.length) throw new NotAvailable('Этих товаров нет в мировой торговле за выбранный год.');
    return {
      columns: columnsOf(
        list,
        (k) => ({ id: heading(k), label: productLabel(heading(k)), item: heading(k) }),
        [
          { id: 'prody', label: 'PRODY', unit: PPP, what: 'ВВП на душу по ППС, доллары 2021 года', get: (k) => b.prody.get(k)! },
          { id: 'rank', label: `Место из ${b.prody.size}`, unit: COUNT, get: (k) => place.get(k)! },
          { id: 'w', label: 'Мировой экспорт', unit: USD, get: (k) => world.get(k) ?? NaN },
        ],
        'prody',
      ),
      notes: [...(await preliminary(store, year)), ...leaning(b, year, list)],
      records: b.w.records,
      steps: {
        data: { text: `BACI, ${year} год: ${count(b.w.records, 'запись', 'записи', 'записей')} «страна и товар». ВВП на душу из данных Всемирного банка` },
        filter: { text: `В расчёте ${count(b.countries.length, 'страна', 'страны', 'стран')}, показано ${count(list.length, 'товар', 'товара', 'товаров')}` },
        calc: { text: 'Среднее ВВП на душу стран-экспортёров, вес страны это доля товара в её экспорте' },
      },
    };
  },
  say({ columns: c }) {
    if (!c?.rows.length) return [];
    const n = c.rows.length;
    const name = (i: number) => `«${c.rows[i].label}» (${fmt(cell(c, i, 'prody'), 0)}${NBSP}$)`;
    return n === 1 ? [`За товаром ${name(0)} на человека.`] : [`Выше всех доход за товаром ${name(0)}, ниже всех ${name(n - 1)}.`];
  },
};
