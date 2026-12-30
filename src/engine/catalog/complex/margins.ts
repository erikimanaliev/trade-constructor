import { margins as marginsOf, theil, type ByProduct, type Margins } from '../../calc/margins';
import { width, yearAxis, type Grid } from '../../data/grid';
import { NotAvailable } from '../../data/store';
import { loadGrid } from '../../data/trade';
import { loadWorldProducts } from '../../data/world';
import { and, count, fmt, years as yearList } from '../../format';
import { eq, frac, id, num, op, paren, row, sub, sum } from '../../formula';
import type { TableResult } from '../../outcome';
import { countLines } from '../../products';
import type { Params } from '../../recipe';
import { countryLabel, expandCountries } from '../../refs';
import { notSameFor, sameFor } from '../../say';
import { unevenYears } from '../../unseen';
import type { Indicator } from '../types';
import { cell, columnsOf, COUNT, inFocus, levelOf, mirrored, num as digits, pct, preliminary, SHARE, span, warn } from './common';

export const byProduct = (g: Grid): ByProduct => new Map(g.items.map((it, n) => [it.id, g.y.subarray(n * width(g), (n + 1) * width(g))]));

const line = (t: TableResult, n: number) => t.y.subarray(n * t.axis.labels.length, (n + 1) * t.axis.labels.length);
/** Первое и последнее известное значение ряда. */
function ends(y: ArrayLike<number>): [number, number] | null {
  let a = 0;
  let b = y.length - 1;
  while (a < y.length && Number.isNaN(y[a])) a++;
  while (b > a && Number.isNaN(y[b])) b--;
  return a < b ? [a, b] : null;
}

const levelFor = (p: Params, chosen: string[]) => levelOf(p.level, p.partner && p.partner !== 'world' ? inFocus(p.partner) : chosen.every(inFocus));

const MARGIN: Record<string, { get: (m: Margins) => Float64Array; name: string }> = {
  ext: { get: (m) => m.ext, name: 'Ширина' },
  int: { get: (m) => m.int, name: 'Глубина' },
  share: { get: (m) => m.share, name: 'Экспорт к экспорту остальных' },
};
const lines = (level: number) => (level === 6 ? 'шести' : 'четырёх');

export const marginsIndicator: Indicator = {
  id: 'margins',
  group: 'structure',
  name: 'Ширина и глубина экспорта',
  short: 'Сколько рынка охватывают товары страны и насколько велик её экспорт внутри них',
  aka: ['extensive margin', 'intensive margin', 'экстенсивная граница', 'интенсивная граница', 'экстенсивная маржа', 'интенсивная маржа', 'Hummels Klenow', 'Хаммелс Кленоу', 'диверсификация'],
  what: 'Ширина показывает, какая часть рынка приходится на товары, которые страна вообще вывозит. Глубина показывает экспорт страны внутри этих товаров по отношению к экспорту всех остальных. Это не доля рынка: если страна продаёт больше, чем все остальные вместе, глубина выше 100\u00a0%. Произведение ширины и глубины равно отношению экспорта страны к экспорту всех остальных.',
  when: 'Когда нужно понять, как страна растёт: осваивает новые товары или продаёт больше прежних. Это обычное разложение в статьях о росте и диверсификации экспорта.',
  limits: [
    'Товар считается освоенным при любой поставке, даже на тысячу долларов. Поэтому ширина велика и у небольших стран.',
    'У авторов каждая страна-покупатель это отдельный рынок, а потом рынки усредняются. Здесь рынок один: весь мир или страна, которую вы назвали.',
    'По четырём знакам ширина обычно больше, чем по шести, и никогда не меньше. Сравнивайте страны только на одном уровне.',
    'Ширина растёт не только от новых товаров. Каждый товар весит столько, сколько его продают остальные страны, поэтому она меняется и при том же наборе, когда меняется их торговля. Появились ли новые товары, видно по их числу.',
  ],
  refs: ['hummels2005'],
  formula: row(
    eq(sub(id('EM'), id('j')), frac(sum(row(id('i'), op('∈'), sub(id('I'), id('j'))), sub(id('x'), row(id('w'), id('i')))), sum(id('i'), sub(id('x'), row(id('w'), id('i')))))),
    op(','),
    eq(sub(id('IM'), id('j')), frac(sum(row(id('i'), op('∈'), sub(id('I'), id('j'))), sub(id('x'), row(id('j'), id('i')))), sum(row(id('i'), op('∈'), sub(id('I'), id('j'))), sub(id('x'), row(id('w'), id('i')))))),
  ),
  where: [
    ['EM_j', 'ширина (extensive margin)'],
    ['IM_j', 'глубина (intensive margin)'],
    ['I_j', 'товары, которые вывозит страна j'],
    ['x_ji', 'экспорт товара i из страны j'],
    ['x_wi', 'экспорт товара i из всех остальных стран, без страны j'],
  ],
  controls: [
    { k: 'countries', step: 'data', label: 'Экспортёры', max: 10, unions: false },
    { k: 'partner', step: 'data', label: 'Рынок', world: true },
    { k: 'level', step: 'data', options: [4, 6] },
    { k: 'years', step: 'filter', min: 2 },
    { k: 'products', step: 'filter' },
    {
      k: 'variant',
      step: 'calc',
      label: 'Что показать',
      options: [
        { id: 'ext', label: 'Ширину', what: 'Какая часть рынка приходится на товары, которые страна вывозит' },
        { id: 'int', label: 'Глубину', what: 'Экспорт страны внутри этих товаров к экспорту остальных' },
        { id: 'growth', label: 'Вклад в рост', what: 'Что изменило вес страны за период: ширина или глубина' },
      ],
    },
  ],
  defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM'], partner: 'world', level: 6, years: [2012, 2024], products: [], variant: 'ext' },
  chart: 'line',
  sources: ['baci'],
  title: (p) => {
    const where = p.partner && p.partner !== 'world' ? ` на рынке ${countryLabel(p.partner, 'g')}` : '';
    return p.variant === 'growth' ? `Что изменило вес стран${where}, ${span(p.years)}: ширина или глубина` : `${p.variant === 'int' ? 'Глубина' : 'Ширина'} экспорта${where}, ${span(p.years)}`;
  },
  async compute(store, p) {
    const market = p.partner && p.partner !== 'world' ? p.partner : null;
    const chosen = expandCountries(p.countries).filter((i) => i !== market);
    const { level, notes } = levelFor(p, chosen);
    const [from, to] = p.years;
    const size = to - from + 1;
    const goods = { years: p.years, level, products: p.products ?? [], exceptProducts: p.exceptProducts ?? [] };
    const [world, ...own] = await Promise.all([
      market ? loadGrid(store, { ...goods, reporter: market, flow: 'm', by: 'product' }) : loadWorldProducts(store, goods),
      ...chosen.map((iso) => loadGrid(store, { ...goods, reporter: iso, flow: 'x', by: 'product', ...(market ? { partners: [market] } : {}) })),
    ]);
    const all = byProduct(world);
    const list = chosen.map((iso, n) => ({ iso, m: marginsOf(byProduct(own[n]), all, size, own[n].rest) }));
    const last = size - 1;
    const where = market ? ` на рынке ${countryLabel(market, 'g')}` : '';
    // Глубина делится на экспорт остальных в тех же товарах. Если других поставщиков нет, делить не на что
    const lone = list.flatMap(({ iso, m }) => {
      const at = [...m.alone.keys()].filter((t) => m.alone[t] && (p.variant === 'int' || (p.variant === 'growth' ? t === 0 || t === last : Number.isNaN(m.ext[t]))));
      return at.length ? [{ iso, at }] : [];
    });
    const blank = list.every(({ m }) => [...(p.variant === 'int' ? m.int : m.ext)].every(Number.isNaN));
    if (lone.length && p.variant !== 'growth' && blank)
      throw new NotAvailable(`${p.variant === 'int' ? 'Глубины' : 'Ширины'} здесь нет: ${lone.length > 1 ? 'товары этих стран' : `товары, которые вывозит ${countryLabel(lone[0].iso)},`}${where} больше никто не поставляет.`, 'Сравнивать не с чем. Возьмите больше товаров, другой рынок или долю рынка.');
    const common = {
      broken: await unevenYears(store, chosen, p.years, { partners: market ? [market] : [], products: goods.products, exceptProducts: goods.exceptProducts }),
      notes: [
        ...(lone.length
          ? [warn('Других поставщиков нет', `${and(lone.map(({ iso, at }) => `${countryLabel(iso)} (${yearList(at.map((t) => from + t))})`))}: те же товары${where} больше никто не поставляет, поэтому экспорт остальных равен нулю и делить на него нельзя. Это пропуск, а не ноль.`)]
          : []),
        ...notes, ...(await preliminary(store, to)), ...(await mirrored(store, chosen, p.years)),
      ],
      records: own.reduce((s, g) => s + g.rows, 0) + world.rows,
      steps: {
        data: { text: `Экспорт ${count(chosen.length, 'страны', 'стран', 'стран')} и ${market ? `весь ввоз ${countryLabel(market, 'g')}` : 'весь мировой экспорт'} по товарам из ${lines(level)} знаков` },
        filter: { text: `${span(p.years)}, ${count(list[0]?.m.all[last] ?? 0, 'товар', 'товара', 'товаров')} на рынке в ${to} году` },
        calc: { text: `Из рынка вычтен экспорт самой страны. Ширина × глубина = экспорт страны к экспорту остальных` },
      },
    };
    if (p.variant === 'growth') {
      // Рост считаем ровно между выбранными годами. Если одного из них нет или база нулевая, роста нет
      const grown = (y: Float64Array) => (y[0] > 0 ? y[last] / y[0] - 1 : NaN);
      return {
        ...common,
        columns: columnsOf(
          list.filter(({ m }) => !Number.isNaN(m.share[0]) || !Number.isNaN(m.share[last])),
          (r) => ({ id: r.iso, label: countryLabel(r.iso), country: r.iso }),
          [
            { id: 'share', label: 'Экспорт к остальным, рост', unit: SHARE, what: 'На сколько изменилось отношение экспорта страны к экспорту остальных', get: ({ m }) => grown(m.share) },
            { id: 'dext', label: 'Ширина, рост', unit: SHARE, get: ({ m }) => grown(m.ext) },
            { id: 'dint', label: 'Глубина, рост', unit: SHARE, get: ({ m }) => grown(m.int) },
            { id: 'ext0', label: `Ширина, ${from}`, unit: SHARE, get: ({ m }) => m.ext[0] },
            { id: 'ext1', label: `Ширина, ${to}`, unit: SHARE, get: ({ m }) => m.ext[last] },
            { id: 'int0', label: `Глубина, ${from}`, unit: { k: 'share', digits: 2 }, get: ({ m }) => m.int[0] },
            { id: 'int1', label: `Глубина, ${to}`, unit: { k: 'share', digits: 2 }, get: ({ m }) => m.int[last] },
            { id: 'goods0', label: `Товаров вывозит, ${from}`, unit: COUNT, get: ({ m }) => m.goods[0] },
            { id: 'goods', label: `Товаров вывозит, ${to}`, unit: COUNT, get: ({ m }) => m.goods[last] },
          ],
          'share',
        ),
      };
    }
    const pick = MARGIN[p.variant ?? 'ext'] ?? MARGIN.ext;
    const y = new Float64Array(chosen.length * size);
    list.forEach(({ m }, n) => y.set(pick.get(m), n * size));
    return {
      ...common,
      table: { axis: yearAxis(from, to), dim: 'country', rows: chosen.map((iso) => ({ id: iso, label: countryLabel(iso), country: iso })), y, unit: { k: 'share', digits: p.variant === 'int' ? 2 : 1 } },
    };
  },
  say({ table: t, columns: c, broken }, p) {
    if (c) {
      if (!c.rows.length) return [];
      const moved = (i: number, col: string) => {
        const v = cell(c, i, col);
        return `${v > 0 ? '+' : ''}${pct(v)}`;
      };
      const fine = [...c.rows.keys()].filter((i) => !Number.isNaN(cell(c, i, 'share')) && sameFor(broken, c.rows[i].id, ...p.years));
      const n = fine.length - 1;
      const tell = (i: number) => `${c.rows[i].label}: вес на рынке ${moved(i, 'share')}, ширина ${moved(i, 'dext')}, глубина ${moved(i, 'dint')}.`;
      return [...(n < 0 ? [] : n ? [tell(fine[0]), tell(fine[n])] : [tell(fine[0])]), ...notSameFor(broken, fine.map((i) => c.rows[i].id))];
    }
    if (!t) return [];
    const wide = p.variant !== 'int';
    const rows = t.rows.flatMap((r, n) => {
      const y = line(t, n);
      const e = ends(y);
      return e ? [{ r, a: y[e[0]], b: y[e[1]], late: e[1] < y.length - 1 ? t.axis.labels[e[1]] : '', same: sameFor(broken, r.id, t.axis.labels[e[0]], t.axis.labels[e[1]]) }] : [];
    });
    if (!rows.length) return [];
    rows.sort((a, b) => b.b - a.b);
    const digit = wide ? 0 : 2;
    // Последнее известное число бывает не за последний год: тогда год называем
    const { late } = rows[0];
    const out = [
      rows.length === 1
        ? `${wide ? 'Ширина' : 'Глубина'} экспорта ${countryLabel(rows[0].r.id, 'g')}${late ? ` в ${late} году` : ''}: ${pct(rows[0].b, digit)}.`
        : wide
        ? `Самый широкий набор товаров у ${countryLabel(rows[0].r.id, 'g')}: на них приходится ${pct(rows[0].b, digit)} рынка${late ? ` (${late} год)` : ''}.`
        : `Больше всех внутри своих товаров занимает ${rows[0].r.label}: ${pct(rows[0].b, digit)} от экспорта остальных${late ? ` (${late} год)` : ''}.`,
    ];
    const what = wide ? 'ширина' : 'глубина';
    const by = rows.filter((x) => x.same && x.a > 0).sort((a, b) => b.b / b.a - a.b / a.a)[0];
    // Рост с нуля в разах не выразить, но это тоже рост
    const fresh = rows.filter((x) => x.same && x.a === 0 && pct(x.b, digit) !== pct(0, digit)).sort((a, b) => b.b - a.b)[0];
    if (rows.length > 1 && fresh) out.push(`С нуля ${what} выросла у ${countryLabel(fresh.r.id, 'g')}: до ${pct(fresh.b, digit)}.`);
    if (rows.length > 1 && by && (!fresh || (by.b > by.a && pct(by.a, digit) !== pct(by.b, digit)))) {
      const [was, now] = [pct(by.a, digit), pct(by.b, digit)];
      out.push(was === now ? `Ни у кого ${what} заметно не выросла.` : `${by.b > by.a ? (fresh ? `Среди остальных сильнее всего ${what} выросла` : `Сильнее всех ${what} выросла`) : `Ни у кого ${what} не выросла, меньше всего снизилась`} у ${countryLabel(by.r.id, 'g')}: с ${was} до ${now}.`);
    }
    return [...out, ...notSameFor(broken, rows.flatMap((x) => (x.same ? [x.r.id] : [])))];
  },
};

const PARTS = [
  { id: 'ext', name: 'ширина' },
  { id: 'int', name: 'глубина' },
] as const;

export const theilParts: Indicator = {
  id: 'theil-parts',
  group: 'concentration',
  name: 'Индекс Тейла: ширина и глубина',
  short: 'Экспорт сосредоточен из-за малого числа товаров или из-за перекоса между ними',
  aka: ['Theil index', 'decomposition', 'разложение индекса Тейла', 'between', 'within', 'диверсификация экспорта', 'Cadot', 'горб диверсификации', 'extensive margin', 'intensive margin'],
  what: 'Индекс Тейла равен нулю, когда страна вывозит все товары поровну, и растёт вместе с концентрацией. Он раскладывается на две части: сколько товаров страна не вывозит совсем (ширина) и насколько неравны те, что вывозит (глубина).',
  when: 'Когда изучают диверсификацию: экспорт стал разнообразнее, потому что появились новые товары или потому что выровнялись прежние. На этом разложении построена работа о «горбе» диверсификации.',
  limits: [
    'Число товаров в справочнике влияет на индекс. Сравнивайте только расчёты с одинаковым числом знаков.',
    'Товар с поставкой на тысячу долларов уже считается вывозимым.',
    'Индекс зависит от цен: когда дорожает нефть, концентрация экспорта России или Казахстана растёт без всяких изменений в производстве.',
  ],
  refs: ['cadot2011', 'theil1967'],
  formula: row(
    id('T'),
    op('='),
    id('ln'),
    paren(frac(id('n'), sub(id('n'), num('1')))),
    op('+'),
    sum(row(id('k'), op('∈'), id('A')), row(sub(id('s'), id('k')), op('·'), id('ln'), paren(row(sub(id('n'), num('1')), op('·'), sub(id('s'), id('k')))))),
  ),
  where: [
    ['T', 'индекс Тейла: 0 при равных долях всех товаров, ln n при одном товаре'],
    ['n', 'сколько товаров есть в справочнике'],
    ['n_1', 'сколько товаров вывозит страна'],
    ['A', 'товары, которые страна вывозит'],
    ['s_k', 'доля товара k в экспорте страны'],
    ['первая часть', 'ширина: неравенство между вывозимыми и невывозимыми товарами'],
    ['вторая часть', 'глубина: неравенство внутри вывозимых товаров'],
  ],
  controls: [
    { k: 'countries', step: 'data', label: 'Страны', max: 10, unions: false },
    { k: 'level', step: 'data', options: [4, 6] },
    { k: 'years', step: 'filter' },
    {
      k: 'variant',
      step: 'calc',
      label: 'Что показать',
      options: [
        { id: 'parts', label: 'Обе части', what: 'Ширина и глубина, вместе дают индекс Тейла' },
        { id: 'total', label: 'Весь индекс', what: 'Удобно, когда стран несколько' },
        { id: 'ext', label: 'Ширину', what: 'Концентрация из-за товаров, которых страна не вывозит' },
        { id: 'int', label: 'Глубину', what: 'Концентрация внутри вывозимых товаров' },
      ],
    },
  ],
  defaults: { countries: ['KAZ'], level: 6, years: [2012, 2024], variant: 'parts' },
  chart: 'area',
  sources: ['baci'],
  title: (p) => {
    const what = { total: 'Индекс Тейла', ext: 'Индекс Тейла, ширина', int: 'Индекс Тейла, глубина' }[p.variant ?? ''] ?? 'Из чего складывается индекс Тейла';
    return `${what}${p.countries.length === 1 ? ` для экспорта ${countryLabel(p.countries[0], 'g')}` : ''}, ${span(p.years)}`;
  },
  async compute(store, p) {
    const chosen = expandCountries(p.countries);
    const { level, notes } = levelFor({ ...p, partner: 'world' }, chosen);
    const [from, to] = p.years;
    const size = to - from + 1;
    const n = countLines(level, [], [], p.long);
    const own = await Promise.all(chosen.map((iso) => loadGrid(store, { reporter: iso, flow: 'x', years: p.years, by: 'product', level })));
    const list = chosen.map((iso, i) => ({ iso, t: theil(byProduct(own[i]), n, size) }));
    const rows =
      (p.variant ?? 'parts') === 'parts'
        ? list.flatMap(({ iso, t }) => PARTS.map((part) => ({ iso, id: chosen.length > 1 ? `${iso}:${part.id}` : part.id, label: chosen.length > 1 ? `${countryLabel(iso)}: ${part.name}` : part.name[0].toUpperCase() + part.name.slice(1), item: part.id, y: t[part.id] })))
        : list.map(({ iso, t }) => ({ iso, id: iso, label: countryLabel(iso), item: undefined, y: t[p.variant as 'total' | 'ext' | 'int'] }));
    const y = new Float64Array(rows.length * size);
    rows.forEach((r, i) => y.set(r.y, i * size));
    const active = list.map(({ iso, t }) => `${countryLabel(iso)} ${fmt(t.active[size - 1], 0)}`);
    return {
      table: {
        axis: yearAxis(from, to),
        dim: (p.variant ?? 'parts') === 'parts' ? 'part' : 'country',
        rows: rows.map((r) => ({ id: r.id, label: r.label, country: r.iso, ...(r.item ? { item: r.item } : {}) })),
        y,
        unit: digits(2),
      },
      broken: await unevenYears(store, chosen, p.years, {}),
      notes: [...notes, ...(await preliminary(store, to)), ...(await mirrored(store, chosen, p.years))],
      records: own.reduce((s, g) => s + g.rows, 0),
      steps: {
        data: { text: `Экспорт ${count(chosen.length, 'страны', 'стран', 'стран')} по товарам из ${lines(level)} знаков` },
        filter: { text: `${span(p.years)}. Сколько товаров вывозили в ${to} году: ${and(active)} из ${fmt(n, 0)}` },
        calc: { text: `Наибольшее возможное значение ln ${fmt(n, 0)} = ${fmt(Math.log(n), 2)}: весь экспорт из одного товара` },
      },
    };
  },
  say({ table: t, broken }, p) {
    if (!t) return [];
    if ((p.variant ?? 'parts') !== 'parts' || t.rows.length !== 2) {
      const rows = t.rows.map((r, n) => ({ r, v: line(t, n)[t.axis.labels.length - 1] })).filter((x) => !Number.isNaN(x.v));
      if (rows.length < 2) return [];
      rows.sort((a, b) => b.v - a.v);
      return [`В ${p.years[1]} году выше всех ${rows[0].r.label} (${fmt(rows[0].v, 2)}), ниже всех ${rows[rows.length - 1].r.label} (${fmt(rows[rows.length - 1].v, 2)}).`];
    }
    const [ext, int] = [line(t, 0), line(t, 1)];
    const e = ends(ext);
    if (!e) return [];
    const [a, b] = e;
    const total = (i: number) => ext[i] + int[i];
    if (!sameFor(broken, p.countries[0], t.axis.labels[a], t.axis.labels[b]))
      return [`Индекс Тейла экспорта ${countryLabel(p.countries[0], 'g')} в ${t.axis.labels[b]} году ${fmt(total(b), 2)}: ширина ${fmt(ext[b], 2)}, глубина ${fmt(int[b], 2)}.`, ...notSameFor(broken)];
    const d = total(b) - total(a);
    const [de, di] = [ext[b] - ext[a], int[b] - int[a]];
    const [was, now] = [fmt(total(a), 2), fmt(total(b), 2)];
    if (was === now) return [`Индекс Тейла экспорта ${countryLabel(p.countries[0], 'g')} почти не изменился: ${was} в ${t.axis.labels[a]} и ${now} в ${t.axis.labels[b]}.`, `Ширина ${de > 0 ? '+' : ''}${fmt(de, 2)}, глубина ${di > 0 ? '+' : ''}${fmt(di, 2)}.`];
    const main = Math.abs(de) > Math.abs(di) ? 'из-за числа товаров' : 'из-за перекоса между уже вывозимыми товарами';
    return [
      `Индекс Тейла экспорта ${countryLabel(p.countries[0], 'g')} ${d > 0 ? 'вырос' : 'снизился'} с ${was} в ${t.axis.labels[a]} до ${now} в ${t.axis.labels[b]}: экспорт стал ${d > 0 ? 'сосредоточеннее' : 'разнообразнее'}.`,
      `${de * di < 0 ? 'Ширина и глубина менялись в разные стороны' : `Изменение в основном ${main}`}: ширина ${de > 0 ? '+' : ''}${fmt(de, 2)}, глубина ${di > 0 ? '+' : ''}${fmt(di, 2)}.`,
    ];
  },
};
