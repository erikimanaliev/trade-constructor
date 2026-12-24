import type { Engine } from '@/engine/api';
import type { Indicator } from '@/engine/catalog/types';
import { width } from '@/engine/data/grid';
import { httpStore } from '@/engine/data/store';
import { count, fmt } from '@/engine/format';
import { frac, id, num, op, row, sub, sum, sup, paren, eq, text } from '@/engine/formula';
import { explain, symbolic } from '@/engine/lang/explain';
import type { Outcome } from '@/engine/outcome';
import type { Params, Recipe, Sheet, TradeBlock } from '@/engine/recipe';
import { countryLabel } from '@/engine/refs';
import { runSheet } from '@/engine/sheet';
import type { SheetRun } from '@/engine/sheetrun';
import { show } from '@/engine/unit';
import { DATA } from '@/config';

/**
 * Временный движок для разработки страницы, пока не готов настоящий (src/engine/client.ts).
 * Числа настоящие: те же файлы BACI, тот же язык формул.
 */
const block = (id: string, p: Partial<TradeBlock>): TradeBlock => ({ id, kind: 'trade', who: 'this', flow: 'm', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 2, ...p });

const flowName = { x: 'экспорт', m: 'импорт', turnover: 'товарооборот', balance: 'сальдо' } as const;
const who = (p: Params) => p.countries.map((c) => countryLabel(c, 'g')).join(', ');

export const INDICATORS: Indicator[] = [
  {
    id: 'share',
    group: 'structure',
    name: 'Доля партнёра',
    short: 'Какая часть торговли приходится на одну страну',
    aka: ['share', 'доля страны', 'зависимость'],
    what: 'Показывает, какую часть экспорта или импорта страны занимает выбранный партнёр.',
    when: 'Когда важен один партнёр: насколько торговля зависит от него и как это меняется.',
    limits: ['Доля растёт и тогда, когда торговля с остальными падает. Смотрите рядом объём в долларах.'],
    refs: [],
    formula: eq(sub(id('S'), id('ij')), frac(sub(id('M'), id('ij')), sum(id('j'), sub(id('M'), id('ij'))))),
    where: [
      ['M_ij', 'импорт страны i из страны j'],
      ['S_ij', 'доля страны j'],
    ],
    controls: [
      { k: 'countries', step: 'data', label: 'Страна', max: 8, unions: true },
      { k: 'flow', step: 'data', options: ['m', 'x', 'turnover'] },
      { k: 'partner', step: 'data', label: 'Партнёр', unions: true },
      { k: 'years', step: 'filter' },
      { k: 'products', step: 'filter' },
    ],
    defaults: { countries: ['RUS'], years: [2012, 2024], flow: 'm', partner: 'CHN' },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Доля ${countryLabel(p.partner ?? 'CHN', 'g')} в ${p.flow === 'x' ? 'экспорте' : p.flow === 'm' ? 'импорте' : 'товарообороте'} ${who(p)}`,
    sheet: (p) => ({
      countries: p.countries,
      years: p.years,
      blocks: [block('A', { flow: p.flow, partners: [p.partner ?? 'CHN'], products: p.products, exceptProducts: p.exceptProducts }), block('B', { flow: p.flow, products: p.products, exceptProducts: p.exceptProducts })],
      expr: 'ДОЛЯ(A; B)',
    }),
  },
  {
    id: 'structure',
    group: 'structure',
    name: 'Структура торговли',
    short: 'Кто партнёры и какие товары, в долях',
    aka: ['состав', 'структура'],
    what: 'Раскладывает экспорт или импорт по партнёрам или товарам.',
    when: 'Когда нужно увидеть весь состав сразу.',
    limits: ['Цены меняются по-разному, поэтому доля в деньгах может вырасти без роста объёма.'],
    refs: [],
    formula: eq(sub(id('s'), id('k')), frac(sub(id('X'), id('k')), sum(id('k'), sub(id('X'), id('k'))))),
    where: [['X_k', 'экспорт товара k']],
    controls: [
      { k: 'countries', step: 'data', label: 'Страна', max: 1, unions: false },
      { k: 'flow', step: 'data', options: ['x', 'm', 'turnover'] },
      { k: 'by', step: 'data', label: 'Разбивка', options: ['partner', 'product'] },
      { k: 'level', step: 'data', options: [2, 4] },
      { k: 'years', step: 'filter' },
      { k: 'products', step: 'filter' },
      { k: 'partners', step: 'filter' },
    ],
    defaults: { countries: ['KAZ'], years: [2012, 2024], flow: 'x', by: 'partner', level: 2 },
    chart: 'share',
    sources: ['baci'],
    title: (p) => `Структура ${p.flow === 'x' ? 'экспорта' : 'импорта'} ${who(p)} ${p.by === 'product' ? 'по товарам' : 'по партнёрам'}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [block('A', { flow: p.flow, by: p.by ?? 'partner', level: p.level ?? 2, partners: p.partners ?? [], products: p.products ?? [], exceptProducts: p.exceptProducts ?? [], exceptPartners: p.exceptPartners ?? [] })], expr: 'A' }),
  },
  {
    id: 'hhi',
    group: 'concentration',
    name: 'Индекс Херфиндаля-Хиршмана (HHI)',
    short: 'Насколько торговля сосредоточена на немногих партнёрах',
    aka: ['hhi', 'herfindahl', 'концентрация'],
    what: 'Сумма квадратов долей всех партнёров. Чем выше, тем сильнее торговля держится на нескольких странах.',
    when: 'Когда важна не одна страна, а разнообразие целиком.',
    limits: ['Пороги 1 000 и 1 800 придуманы для рынков внутри США, для торговли стран это только ориентир.'],
    refs: [],
    formula: eq(id('HHI'), row(num('10 000'), op('·'), sum(id('j'), sup(paren(frac(sub(id('M'), id('j')), sum(id('j'), sub(id('M'), id('j'))))), num('2'))))),
    where: [['M_j', 'импорт из страны j']],
    controls: [
      { k: 'countries', step: 'data', label: 'Страны', max: 8, unions: false },
      { k: 'flow', step: 'data', options: ['x', 'm'] },
      { k: 'by', step: 'data', label: 'Концентрация', options: ['partner', 'product'] },
      { k: 'years', step: 'filter' },
      { k: 'products', step: 'filter' },
      { k: 'variant', step: 'calc', label: 'Вид', options: [{ id: 'plain', label: 'обычный', what: 'Сумма квадратов долей, от 0 до 10 000' }, { id: 'norm', label: 'нормированный', what: 'Не зависит от числа партнёров' }] },
    ],
    defaults: { countries: ['KAZ', 'UZB', 'KGZ', 'BLR'], years: [2012, 2024], flow: 'm', by: 'partner', variant: 'plain' },
    bands: [
      { from: 1000, to: 1800, label: 'от 1 000: умеренная концентрация' },
      { from: 1800, to: 10000, label: 'от 1 800: высокая концентрация' },
    ],
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Концентрация ${p.flow === 'x' ? 'экспорта' : 'импорта'} по партнёрам: ${p.countries.map((c) => countryLabel(c)).join(', ')}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [block('A', { flow: p.flow, by: p.by ?? 'partner', level: 4, products: p.products ?? [] })], expr: p.variant === 'norm' ? 'HHIN(A)' : 'HHI(A)' }),
  },
  {
    id: 'flow',
    group: 'flows',
    name: 'Объём торговли',
    short: 'Экспорт, импорт, оборот и сальдо в долларах',
    aka: ['экспорт', 'импорт', 'сальдо'],
    what: 'Сколько страна продала или купила за год.',
    when: 'С этого начинают любой разбор.',
    limits: ['Доллары текущие: рост цен виден как рост торговли.'],
    refs: [],
    formula: eq(id('X'), sum(id('j'), sum(id('k'), sub(id('x'), id('jk'))))),
    where: [['x_jk', 'поставка товара k в страну j']],
    controls: [
      { k: 'countries', step: 'data', label: 'Страны', max: 8, unions: true },
      { k: 'flow', step: 'data', options: ['x', 'm', 'turnover', 'balance'] },
      { k: 'years', step: 'filter' },
      { k: 'partners', step: 'filter' },
      { k: 'products', step: 'filter' },
    ],
    defaults: { countries: ['RUS'], years: [2012, 2024], flow: 'balance' },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `${flowName[p.flow ?? 'x'].replace(/^./, (c) => c.toUpperCase())} ${who(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [block('A', { flow: p.flow, partners: p.partners ?? [], products: p.products ?? [], exceptPartners: p.exceptPartners ?? [], exceptProducts: p.exceptProducts ?? [] })], expr: 'A' }),
  },
];
void text;

const store = httpStore(new URL(DATA, location.href).href);
const runs = new Map<string, Promise<SheetRun>>();
const sheetOf = (r: Recipe): Sheet => {
  if (r.mode === 'formula') return r.sheet;
  if (r.mode === 'indicator') return INDICATORS.find((i) => i.id === r.id)!.sheet!(r.p);
  throw new Error('Модели появятся вместе с настоящим движком');
};
const run = (s: Sheet) => {
  const key = JSON.stringify(s);
  let p = runs.get(key);
  if (!p) runs.set(key, (p = runSheet(store, s)));
  p.catch(() => runs.delete(key));
  return p;
};

export const stub: Engine = {
  async run(r): Promise<Outcome> {
    const sheet = sheetOf(r);
    const s = await run(sheet);
    const ind = r.mode === 'indicator' ? INDICATORS.find((i) => i.id === r.id)! : null;
    const t = s.table;
    const w = width(s.runs[0].value);
    const last = w - 1;
    const a = s.runs[0].env.A ?? Object.values(s.runs[0].env)[0];
    const tot = Array.from({ length: w }, (_, c) => a.items.reduce((x, _, i) => x + (a.y[i * w + c] || 0), 0));
    return {
      title: ind ? ind.title((r as { p: Params }).p) : (r.title ?? 'Своя формула'),
      say: [`${t.rows[0].label}: ${show(t.y[last], t.unit)} в ${t.axis.labels[last]} году, в ${t.axis.labels[0]} было ${show(t.y[0], t.unit)}.`],
      notes: sheet.countries.includes('RUS') ? [{ level: 'warn', title: 'Россия не публикует торговлю по странам с 2022 года', text: 'Числа за 2022–2024 годы собраны из отчётов её партнёров. Торговля с Беларусью в них не видна: обе страны молчат.' }] : [],
      steps: {
        data: { text: `${count(s.records, 'запись', 'записи', 'записей')} BACI`, spark: tot },
        filter: { text: `${sheet.years[0]}–${sheet.years[1]}, строк: ${fmt(t.rows.length, 0)}` },
        calc: { text: `${show(t.y[last], t.unit)} в ${t.axis.labels[last]} году`, spark: Array.from(t.y.subarray(0, w)) },
        view: { text: '' },
      },
      sources: s.sources,
      method: ind ? { formulas: [{ f: ind.formula }], where: ind.where, text: [ind.what], limits: ind.limits, refs: ind.refs } : { formulas: [{ f: symbolic(s.root, s.runs[0].env) }], where: [], text: [], limits: [], refs: [] },
      bands: ind?.bands,
      gaps: s.gaps,
      records: s.records,
      table: t,
    };
  },
  async explain(r, rowId, period) {
    const s = await run(sheetOf(r));
    const [c, item] = rowId.includes('|') ? rowId.split('|') : [s.runs.length > 1 ? rowId : s.runs[0].id, rowId];
    const cr = s.runs.find((x) => x.id === c) ?? s.runs[0];
    const single = cr.value.dim === 'total';
    return explain(s.root, cr.env, single ? 'total' : item, cr.value.axis.labels.indexOf(period), cr.memo);
  },
};
