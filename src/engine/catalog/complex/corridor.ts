import { corridor, type CorridorResult, type CorridorRow } from '../../calc/corridor';
import { oldCodes, silentYears } from '../../data/reporting';
import { loadReported } from '../../data/reported';
import { NotAvailable, type Store } from '../../data/store';
import { readMeta, readReporting } from '../../data/trade';
import { and, count, fmt, years as yearList } from '../../format';
import { id, num, op, paren, row, sub, text } from '../../formula';
import type { Note } from '../../outcome';
import type { Params } from '../../recipe';
import { country, countryLabel, expandCountries } from '../../refs';
import { short, value } from '../../say';
import { USD } from '../../unit';
import type { Indicator } from '../types';
import { cell, columnsOf, COUNT, inFocus, info, labelsOf, levelOf, listed, pct, preliminary, SHARE, span, warn } from './common';

type Years = [number, number];

/** «До» кончается базовым годом, «после» начинается со следующего. */
function periods({ years: [from, to], base }: Params): { before: Years; after: Years } {
  const last = Math.min(Math.max(base ?? 2021, from), to - 1);
  return { before: [from, last], after: [last + 1, to] };
}

const usd = (v: number) => value(v, USD);
const ends = (p: Params) => ({ origin: p.partner ?? 'CHN', dest: p.dest ?? 'RUS' });
const viasOf = (p: Params) => expandCountries(p.countries).filter((i) => i !== ends(p).origin && i !== ends(p).dest);

/** Меньше этой части нынешнего вывоза в год: можно считать, что раньше страна товар почти не вывозила */
const LITTLE = 0.1;
type Line = CorridorRow & { via: string };
const before = (r: CorridorRow) => (r.allOut === 0 ? 'нет' : r.allOut < LITTLE * r.out[1] ? 'почти нет' : 'да');

/** О вывозе каких стран ничего не известно и у каких средние взяты не по всем годам. */
function unknown(all: CorridorResult[], origin: string, dest: string, { before: b, after: a }: ReturnType<typeof periods>): Note[] {
  const size = ([x, y]: Years) => y - x + 1;
  const gone = all.filter((r) => !r.known[0].length || !r.known[1].length);
  const part = all.filter((r) => !gone.includes(r) && (r.known[0].length < size(b) || r.known[1].length < size(a)));
  // У одной страны может молчать пара «откуда», у другой пара «куда»: называем именно тот поток, которого не видно
  const why = (r: CorridorResult) => {
    const flows = [
      ...(r.blank.into.length ? [`о ввозе из ${countryLabel(origin, 'g')} за ${yearList(r.blank.into)}`] : []),
      ...(r.blank.out.length ? [`о вывозе ${countryLabel(dest, 'to')} за ${yearList(r.blank.out)}`] : []),
    ];
    return `${countryLabel(r.via)}: ${and(flows)}`;
  };
  return [
    ...(gone.length
      ? [warn('О части стран судить нельзя', `Ни одна из двух сторон не сообщила: ${gone.map(why).join('; ')}. Это пропуск, а не ноль, поэтому в расчёте ${gone.length > 1 ? 'этих стран' : 'этой страны'} нет.`)]
      : []),
    ...(part.length ? [info('Средние взяты не по всем годам', `Ни одна из двух сторон не сообщила: ${part.map(why).join('; ')}. Средние посчитаны по остальным годам.`)] : []),
  ];
}

/** Поток в страну, которая не отчитывается, виден только из отчётов продавцов. */
async function oneSided(store: Store, vias: string[], dest: string, { before: b, after: a }: ReturnType<typeof periods>): Promise<Note[]> {
  const reporting = await readReporting(store);
  const silent = (iso: string) => silentYears(reporting, iso, Array.from({ length: a[1] - b[0] + 1 }, (_, n) => b[0] + n));
  const late = oldCodes(reporting, [...vias, dest], [b[0], a[1]]);
  const away = silent(dest);
  const own = vias.map((iso) => ({ iso, list: silent(iso) })).filter((x) => x.list.length);
  if (!away.length && !own.length) return late;
  return [
    warn(
      'Поток виден только с одной стороны',
      [
        away.length ? `От ${countryLabel(dest, 'g')} данных в ООН нет: ${yearList(away)}. Вывоз ${countryLabel(dest, 'to')} за эти годы известен только по отчётам самих стран-посредников, сверить его со второй стороной нельзя.` : '',
        own.length ? `Не отчитались сами: ${listed(own.map((x) => `${countryLabel(x.iso)} (${yearList(x.list)})`), 5)}. Их торговля собрана по отчётам партнёров.` : '',
      ].filter(Boolean).join(' '),
    ),
    ...late,
  ];
}

/** Во сколько раз расходятся отчёты двух сторон, в какую бы сторону ни шла разница */
const wider = (a: number, b: number) => (a > 0 && b > 0 ? Math.max(a, b) / Math.min(a, b) : NaN);

/** Одна и та же торговля в двух версиях BACI и в отчётах обеих сторон. Называем страны, где числа расходятся сильно. */
async function disputed(store: Store, vias: string[], origin: string, year: number, codes: number): Promise<Note[]> {
  const { baseYear } = await readMeta(store);
  const inBaci = async (path: string) => {
    if (!(await store.has(path))) return NaN;
    const c = await store.parquet(path);
    let s = 0;
    for (let r = 0; r < c.v.length; r++) if (c.t[r] === year - baseYear && c.p[r] === country(origin).c) s += c.v[r];
    return s;
  };
  const told = async (who: string, flow: 'x' | 'm', partner: string) => {
    try {
      return (await loadReported(store, { id: '', kind: 'reported', who, flow, partner, products: [], by: 'total', freq: 'year' }, { me: who, years: [year, year] })).y[0];
    } catch (e) {
      if (e instanceof NotAvailable) return NaN;
      throw e;
    }
  };
  const list = await Promise.all(
    vias.filter(inFocus).map(async (iso) => {
      const [v12, v17, sent, got] = await Promise.all([
        inBaci(`baci/f/${iso}/m/partners.parquet`), inBaci(`baci/f/${iso}/m/partners-hs17.parquet`), told(origin, 'x', iso), told(iso, 'm', origin),
      ]);
      return { iso, v12, v17, sent, got, gap: Math.max(Math.abs(v17 / v12 - 1) || 0, wider(sent, got) - 1 || 0) };
    }),
  );
  const wide = list.filter((x) => Math.abs(x.v17 / x.v12 - 1) > 0.1 || wider(x.sent, x.got) > 1.25).sort((a, b) => b.gap - a.gap);
  if (!wide.length) return [];
  const from = countryLabel(origin, 'g');
  const said = wide.slice(0, 3).map(({ iso, v12, v17, sent, got }) => {
    const parts = [
      `${usd(v12)} в BACI по кодам ${codes} года`,
      v17 > 0 ? `${usd(v17)} по кодам 2017 года` : '',
      got > 0 ? `${usd(got)} по отчёту самой страны` : '',
      sent > 0 ? `${usd(sent)} по отчёту ${from}` : '',
    ];
    return `${countryLabel(iso)}: ${parts.filter(Boolean).join(', ')}.`;
  });
  return [warn(`Ввоз из ${from}: источники расходятся`, `Один и тот же ввоз за ${year} год по разным источникам. ${said.join(' ')} В расчёте взяты коды ${codes} года. Если вывод держится на такой стране, проверьте его и по остальным источникам.`)];
}

export const corridorIndicator: Indicator = {
  id: 'corridor',
  group: 'mirror',
  name: 'Возможный реэкспорт',
  short: 'По каким товарам ввоз из Китая и вывоз в Россию выросли вместе',
  aka: ['реэкспорт', 're-export', 'параллельный импорт', 'транзит', 'перепродажа', 'страны-посредники', 'обход санкций', 'transshipment', 'entrepôt trade', 'Eurasian roundabout', 'сопоставление потоков', 'Китай Казахстан Россия', 'Китай Кыргызстан Россия'],
  what: 'Показатель сравнивает три страны: откуда товар, через кого он мог пройти и куда. По каждому товару видно, насколько у средней страны вырос ввоз из первой и насколько вырос вывоз в третью. Меньшая из двух прибавок показывает, насколько потоки выросли вместе. Это признак для проверки, а не доказательство реэкспорта.',
  when: 'Когда нужно сузить поиск: из тысячи товаров выбрать те, где реэкспорт вообще возможен, и дальше проверять их по документам, ценам и отчётам компаний.',
  limits: [
    'Совпадение потоков не доказывает реэкспорт. Страна могла оставить китайский товар себе, а в Россию продать свой или купленный в другом месте. Торговая статистика не видит, те же ли это вещи.',
    'Меньшая из двух прибавок это не объём реэкспорта. Он может быть больше, если дальше ушла и часть прежнего ввоза, или меньше, если новый ввоз остался в стране.',
    'Если страна вывозила товар и раньше, рост мог дать её собственный товар. Но и прежний вывоз мог быть перепродажей: статистика этого не различает.',
    'С 2022 года Россия не передаёт данные в ООН, и вывоз в неё виден только по отчётам стран-посредников. Торговля Беларуси с Россией с 2022 года неизвестна совсем, поэтому цепочку, где они стоят рядом, за эти годы посчитать нельзя. С другими странами Беларусь считается.',
    'Торговлю внутри ЕАЭС считают не по таможенным декларациям, а по статистическим формам. Страны вправе не учитывать мелкие поставки, поэтому часть вывоза в Россию в данные не попадает.',
    'Прибавка зависит от базового периода. В 2020 году торговля во многих странах просела, и по сравнению с одним этим годом рост покажется больше.',
    'Правило «меньшая из двух прибавок» придумано для этого сайта. В работах из списка литературы его нет: например, в статье о евразийском обходном пути перенаправленную торговлю ищут регрессиями.',
  ],
  refs: ['feenstra2004', 'chupilkin2025', 'imts2010', 'eec2018', 'unsd2019'],
  formula: row(
    sub(id('C'), id('k')), op('='), id('max'),
    paren(row(num('0'), op(','), text(' '), id('min'), paren(row(sub(id('ΔM'), id('k')), op(','), text(' '), sub(id('ΔX'), id('k')))))),
  ),
  where: [
    ['C_k', 'насколько ввоз и вывоз товара k выросли вместе'],
    ['ΔM_k', 'прибавка ввоза товара k из страны отправления: среднее за год «после» минус среднее за год «до»'],
    ['ΔX_k', 'прибавка вывоза товара k в страну назначения, посчитанная так же'],
  ],
  controls: [
    { k: 'partner', step: 'data', label: 'Откуда' },
    { k: 'countries', step: 'data', label: 'Через какие страны', max: 10, unions: false },
    { k: 'dest', step: 'data', label: 'Куда' },
    { k: 'level', step: 'data', options: [4, 6] },
    { k: 'years', step: 'filter', min: 2 },
    { k: 'products', step: 'filter' },
    { k: 'base', step: 'calc', label: 'Последний год «до»', min: 2012, max: 2023, hint: 'Годы до него и он сам сравниваются с годами после него' },
    {
      k: 'variant',
      step: 'calc',
      label: 'Что показать',
      options: [
        { id: 'goods', label: 'Товары', what: 'Строка на каждый товар, который страна вывозит в страну назначения' },
        { id: 'countries', label: 'Страны', what: 'Сумма по всем товарам, чтобы сравнить посредников' },
      ],
    },
  ],
  defaults: { countries: ['KAZ', 'KGZ', 'UZB', 'ARM'], partner: 'CHN', dest: 'RUS', level: 4, years: [2019, 2024], base: 2021, products: [], variant: 'goods' },
  chart: 'bar',
  sources: ['baci', 'comtrade'],
  title: (p) => {
    const { origin, dest } = ends(p);
    const { before: b, after: a } = periods(p);
    const vias = viasOf(p);
    return `${countryLabel(origin)} → ${vias.length > 4 ? count(vias.length, 'страна', 'страны', 'стран') : vias.map((i) => countryLabel(i)).join(', ')} → ${countryLabel(dest)}: где ввоз и вывоз выросли вместе, ${span(a)} к ${span(b)}`;
  },
  async compute(store, p) {
    const { origin, dest } = ends(p);
    const vias = viasOf(p);
    if (origin === dest || !vias.length) throw new NotAvailable('Нужны три разные страны: откуда, через кого и куда.', 'Поменяйте одну из них.');
    const when = periods(p);
    const { before: b, after: a } = when;
    const { level, notes } = levelOf(p.level, vias.every(inFocus));
    const goods = { level, products: p.products ?? [], exceptProducts: p.exceptProducts ?? [] };
    const all = await Promise.all(vias.map((via) => corridor(store, { origin, via, dest, base: b, now: a, ...goods, minValue: 1000, minGrowth: 2 })));
    const got = all.filter((r) => r.known[0].length && r.known[1].length);
    if (!got.length)
      throw new NotAvailable(`${unknown(all, origin, dest, when)[0].text.split('. ')[0]}.`, 'Это пропуск в данных, а не нулевая торговля. Возьмите другую страну или другой период.');
    const list: Line[] = got.flatMap((r) => r.rows.filter((x) => x.out[1] > 0).map((x) => ({ via: r.via, ...x }))).sort((x, y) => y.matched - x.matched);
    const name = await labelsOf(store, [...new Set(list.map((r) => r.id))]);
    const [from, to] = [countryLabel(origin, 'g'), countryLabel(dest, 'to')];
    const both = list.filter((r) => r.matched > 0);
    const several = got.length > 1;
    const usdCol = { unit: USD };
    // Прямой поток бывает виден не за все годы, за которые видны остальные: тогда у его столбца свой период
    const shorter = got.some((r) => r.straight.some((l, k) => l.length !== r.known[k].length)) ? and([...new Set(got.map((r) => (r.straight.every((l) => l.length) ? `${yearList(r.straight[1])} минус ${yearList(r.straight[0])}` : 'годы не известны')))]) : '';
    return {
      columns:
        p.variant === 'countries'
          ? columnsOf(
              got.map((r) => ({ r, up: r.rows.reduce((s, x) => s + Math.max(0, x.out[1] - x.out[0]), 0) })),
              ({ r }) => ({ id: r.via, label: countryLabel(r.via), country: r.via }),
              [
                { id: 'both', label: 'Выросли вместе', ...usdCol, what: 'Сумма по товарам: меньшая из двух прибавок, ввоза и вывоза, в год', get: ({ r }) => r.matched },
                { id: 'part', label: `Доля в прибавках вывоза ${to}`, unit: SHARE, what: 'К сумме прибавок по товарам, вывоз которых вырос. Товары, вывоз которых упал, в неё не входят', get: ({ r, up }) => (up ? r.matched / up : NaN) },
                { id: 'fresh', label: 'Из них раньше почти не вывозили', ...usdCol, what: `Товары, весь вывоз которых «до» был меньше ${pct(LITTLE)} нынешнего вывоза ${to}`, get: ({ r }) => r.rows.reduce((s, x) => s + (before(x) === 'да' ? 0 : x.matched), 0) },
                { id: 'goods', label: 'Товаров, где выросли оба потока', unit: COUNT, get: ({ r }) => r.rows.filter((x) => x.matched > 0).length },
                { id: 'din', label: `Ввоз из ${from}, прибавка`, ...usdCol, get: ({ r }) => r.intoGrowth },
                { id: 'dout', label: `Вывоз ${to}, прибавка`, ...usdCol, get: ({ r }) => r.outGrowth },
              ],
              'both',
            )
          : columnsOf<Line>(
              list,
              (r) => ({ id: several ? `${r.via}|${r.id}` : r.id, label: several ? `${countryLabel(r.via)} · ${name(r.id)}` : name(r.id), country: r.via, item: r.id }),
              [
                { id: 'both', label: 'Выросли вместе', ...usdCol, what: 'Меньшая из двух прибавок, ввоза и вывоза, в год. Ноль, если хотя бы один поток не вырос', get: (r) => r.matched },
                { id: 'din', label: `Ввоз из ${from}, прибавка`, ...usdCol, what: `Среднее за год: ${span(a)} минус ${span(b)}`, get: (r) => r.into[1] - r.into[0] },
                { id: 'dout', label: `Вывоз ${to}, прибавка`, ...usdCol, what: `Среднее за год: ${span(a)} минус ${span(b)}`, get: (r) => r.out[1] - r.out[0] },
                { id: 'share', label: `Доля ${from} во ввозе товара`, unit: SHARE, what: `Из всего, что страна ввезла за ${span(a)}`, get: (r) => (r.allIn ? r.into[1] / r.allIn : NaN) },
                { id: 'own', label: `Весь вывоз товара, ${span(b)}`, ...usdCol, what: 'Во все страны, в среднем за год. Мало или ноль: раньше страна этим почти не торговала', get: (r) => r.allOut },
                { id: 'in0', label: `Ввоз из ${from}, ${span(b)}`, ...usdCol, get: (r) => r.into[0] },
                { id: 'in1', label: `Ввоз из ${from}, ${span(a)}`, ...usdCol, get: (r) => r.into[1] },
                { id: 'out0', label: `Вывоз ${to}, ${span(b)}`, ...usdCol, get: (r) => r.out[0] },
                { id: 'out1', label: `Вывоз ${to}, ${span(a)}`, ...usdCol, get: (r) => r.out[1] },
                ...(list.some((r) => !Number.isNaN(r.direct[1]))
                  ? [{ id: 'direct', label: `Прямой вывоз из ${from} ${to}, прибавка${shorter ? ` (${shorter})` : ''}`, ...usdCol, what: shorter ? `Среднее за год: ${shorter}. За остальные годы прямой поток неизвестен, поэтому с соседними столбцами его прямо не сравнить` : 'Если вырос и он, спрос мог вырасти в целом', get: (r: Line) => r.direct[1] - r.direct[0] }]
                  : []),
              ],
              'both',
              { texts: [{ id: 'before', label: 'Вывозила ли раньше', get: before }] },
            ),
      notes: [
        warn('Совпадение потоков ещё не реэкспорт', `Таблица показывает, по каким товарам ввоз из ${from} и вывоз ${to} выросли одновременно. Страна могла ввезти товар для себя, а вывезти свой такой же. Доказать реэкспорт можно только документами о происхождении и движении товара.`),
        ...unknown(all, origin, dest, when),
        ...(await disputed(store, got.map((r) => r.via), origin, a[1], p.long ? 1992 : 2012)),
        ...(await oneSided(store, got.map((r) => r.via), dest, when)),
        ...(await preliminary(store, a[1])),
        ...notes,
      ],
      records: got.reduce((s, r) => s + r.records, 0),
      steps: {
        data: { text: `Ввоз из ${from}, вывоз ${to} и вся торговля ${several ? count(got.length, 'страны', 'стран', 'стран') : countryLabel(got[0].via, 'g')} по товарам из ${level === 4 ? 'четырёх' : 'шести'} знаков` },
        filter: { text: `До: ${span(b)}, после: ${span(a)}. ${several ? 'Пар «страна и товар»' : 'Товаров'}, которые вывозили ${to}: ${fmt(list.length, 0)}` },
        calc: { text: `Сравнили средние за год. Ввоз и вывоз выросли вместе в ${count(both.length, 'случае', 'случаях', 'случаях')} из ${fmt(list.length, 0)}` },
      },
    };
  },
  say({ columns: c }, p) {
    if (!c) return [];
    const { origin, dest } = ends(p);
    const { before: b, after: a } = periods(p);
    const [from, to] = [countryLabel(origin, 'g'), countryLabel(dest, 'to')];
    const last = 'Это список для проверки, а не доказательство реэкспорта.';
    const sum = c.rows.reduce((s, _, i) => s + cell(c, i, 'both'), 0);
    if (!sum) return [`Товаров, по которым ввоз из ${from} и вывоз ${to} выросли вместе, не нашлось.`];
    if (p.variant === 'countries') {
      const tell = (i: number) => `${countryLabel(c.rows[i].id, 'g')}: ${usd(cell(c, i, 'both'))} в год, ${pct(cell(c, i, 'part'))} прибавок по товарам, вывоз которых ${to} вырос${cell(c, i, 'dout') < 0 ? ` (весь вывоз ${to} при этом снизился на ${usd(-cell(c, i, 'dout'))})` : ''}`;
      const n = c.rows.length - 1;
      return [`Больше всего ввоз из ${from} и вывоз ${to} выросли вместе у ${tell(0)}.`, ...(n ? [`Меньше всего у ${tell(n)}.`] : []), last];
    }
    const n = c.rows.filter((_, i) => cell(c, i, 'both') > 0).length;
    const top = c.rows.slice(0, 3).flatMap((r, i) => (cell(c, i, 'both') > 0 ? [`${short(r.label, 70)} (${usd(cell(c, i, 'both'))})`] : []));
    return [
      `По одним и тем же товарам ввоз из ${from} и вывоз ${to} вместе выросли на ${usd(sum)} в год (${span(a)} к ${span(b)}). ${c.rows.some((r) => r.id.includes('|')) ? 'Таких пар «страна и товар»' : 'Таких товаров'} ${fmt(n, 0)}.`,
      `Больше всего: ${and(top)}.`,
      last,
    ];
  },
};
