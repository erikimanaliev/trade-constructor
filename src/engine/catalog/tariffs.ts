import { frac, id, num, op } from '../formula';
import { ONE_SHEET, macro, minus, r, span, total, v, who, YEARS } from './build';
import { NotAvailable, type Store } from '../data/store';
import { readTariffs } from '../data/tariffs';
import { and, years as yearList } from '../format';
import type { Note, Row } from '../outcome';
import type { Params } from '../recipe';
import { BY_ISO, countryLabel } from '../refs';
import type { Control, Indicator, Special } from './types';

const CODE: Record<string, string> = {
  'applied-w': 'TM.TAX.MRCH.WM.AR.ZS',
  'applied-s': 'TM.TAX.MRCH.SM.AR.ZS',
  'mfn-w': 'TM.TAX.MRCH.WM.FN.ZS',
  'mfn-s': 'TM.TAX.MRCH.SM.FN.ZS',
};
const KIND: Control = {
  k: 'variant',
  step: 'calc',
  label: 'Какая пошлина',
  options: [
    { id: 'applied-w', label: 'фактическая, с весами', what: 'С учётом льгот, веса по импорту. Обычно берут её' },
    { id: 'mfn-w', label: 'без льгот, с весами', what: 'Ставка для всех членов ВТО (РНБ), веса по импорту' },
    { id: 'applied-s', label: 'фактическая, простая', what: 'С учётом льгот, все товары равны' },
    { id: 'mfn-s', label: 'без льгот, простая', what: 'Ставка для всех членов ВТО (РНБ), все товары равны' },
  ],
};
const NAME: Record<string, string> = { 'applied-w': 'Фактическая пошлина', 'applied-s': 'Фактическая пошлина, простое среднее', 'mfn-w': 'Пошлина без льгот', 'mfn-s': 'Пошлина без льгот, простое среднее' };

const LIMITS = [
  'За 2019 год значений нет ни у кого, кроме Гонконга и Макао, где пошлин не берут: у Всемирного банка пошлины этого года завышены из-за ошибки в продуктах питания. Для США он даёт 13,8 % вместо 1,6 % в WITS. Убран и 2013 год у Молдовы: ставка на один год выросла вдвое и вернулась обратно.',
  'Фактической пошлины нет и за годы, в которых источник потерял льготы: например, у Казахстана в 2015 году, у России в 2010 и 2015. У стран СНГ до 2006 года льготы почти не записаны, хотя между собой они торговали без пошлин, поэтому эти годы тоже убраны. У других стран в 1990-е и начале 2000-х льготы могли записать не полностью.',
  'Данные выходят с задержкой в несколько лет, и по многим странам есть не каждый год.',
  'Антидемпинговые и ответные пошлины сюда не входят, в том числе пошлины торговой войны США и Китая.',
];

const seller = (p: Params) => p.partner ?? 'CHN';

/** Средняя пошлина каждой страны на товары одного поставщика, срезы раз в три года. */
async function pairs(store: Store, p: Params): Promise<Special> {
  const from = BY_ISO.get(seller(p));
  const list = p.countries.filter((c) => c !== seller(p));
  if (!from || !list.length || list.some((c) => !BY_ISO.has(c))) throw new NotAvailable('Здесь нужны отдельные страны, а не группы.', 'Выберите, чьи товары и кто берёт с них пошлину.');
  const d = await readTariffs(store);
  const at = new Map(list.map((iso, k) => [BY_ISO.get(iso)!.c, k]));
  const all: number[] = [...new Set(Array.from(d.y))];
  const labels = all.filter((y) => y >= p.years[0] && y <= p.years[1]).sort();
  const y = new Float64Array(list.length * labels.length).fill(NaN);
  let records = 0;
  for (let k = 0; k < d.t.length; k++) {
    const row = at.get(d.j[k]);
    const t = labels.indexOf(d.y[k]);
    if (d.i[k] !== from.c || row === undefined || t < 0) continue;
    y[row * labels.length + t] = d.t[k];
    records++;
  }
  if (labels.length && !records) throw new NotAvailable(`На сайте нет пошлин между этими странами за выбранные годы: ${and([from.i, ...list].map((c) => countryLabel(c)))}. Их нет у CEPII или мы убрали их из-за ошибок в источнике.`, 'Выберите другого поставщика или другие страны.');
  const known = (row: number) => labels.filter((_, t) => Number.isFinite(y[row * labels.length + t]));
  const none = labels.length ? list.filter((_, k) => !known(k).length) : [];
  const holes = list.flatMap((iso, k) => (known(k).length && known(k).length < labels.length ? [`${countryLabel(iso)} за ${yearList(labels.filter((q) => !known(k).includes(q)))}`] : []));
  const notes: Note[] = [];
  if (!labels.length) notes.push({ level: 'warn', title: 'За эти годы пошлин нет', text: 'Набор выходит раз в три года. Выберите отрезок, куда попадает 2010, 2013, 2016 или 2019 год.' });
  if (none.length) notes.push({ level: 'info', title: 'Не по всем странам есть данные', text: `За выбранные годы здесь нет пошлин, которые берут эти страны: ${and(none.map((c) => countryLabel(c)))}. Их нет у CEPII или мы убрали их из-за ошибок в источнике.` });
  if (holes.length) notes.push({ level: 'info', title: 'Часть лет убрана', text: `${holes.join('; ')}: в источнике ошибка или старые ставки, поэтому здесь пропуск.` });
  return { table: { axis: { kind: 'year', labels: labels.map(String) }, dim: 'country', rows: list.map((iso): Row => ({ id: iso, label: countryLabel(iso), country: iso })), y, unit: { k: 'percent' } }, notes, records };
}

/** Средние пошлины стран (Всемирный банк) и пошлины между парами стран (CEPII MAcMap). */
export const TARIFF_INDICATORS: Indicator[] = [
  {
    id: 'tariff',
    group: 'tariffs',
    name: 'Средняя импортная пошлина',
    short: 'Сколько процентов от цены страна в среднем берёт на границе',
    aka: ['тариф', 'таможенная пошлина', 'РНБ', 'режим наибольшего благоприятствования', 'протекционизм', 'tariff', 'MFN', 'applied tariff', 'import duty'],
    what: 'Средняя ставка ввозной пошлины. Фактическая учитывает льготы: внутри ЕАЭС и СНГ она почти везде нулевая. Ставка без льгот это то, что платят остальные члены ВТО.',
    when: 'Когда нужно сравнить, насколько страны защищают свой рынок, или увидеть, как менялся тариф: например, у Кыргызстана и Армении после входа в ЕАЭС.',
    limits: ['Среднее с весами занижает защиту: товары с высокой пошлиной ввозят меньше, и вес у них маленький. Поэтому рядом смотрите простое среднее.', ...LIMITS],
    refs: ['anderson2005', 'wdi-tariff'],
    formula: r(v('τ', 'jt'), op('='), total('i,k', v('w', 'ijkt'), v('τ', 'ijkt'))),
    where: [['τ_ijkt', 'ставка страны j на товар k из страны i'], ['w_ijkt', 'доля этой поставки в импорте страны j; у простого среднего все товары равны']],
    controls: [ONE_SHEET('Страны', 12), KIND, YEARS],
    defaults: { countries: ['RUS', 'KAZ', 'KGZ', 'UZB', 'CHN'], years: [2012, 2021], variant: 'applied-w' },
    chart: 'line',
    sources: ['wb'],
    title: (p) => `${NAME[p.variant ?? 'applied-w'] ?? NAME['applied-w']}: ${who(p)}, ${span(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [macro('A', CODE[p.variant ?? 'applied-w'] ?? CODE['applied-w'])], expr: 'A', unit: { k: 'percent' } }),
  },
  {
    id: 'tariff-margin',
    group: 'tariffs',
    name: 'Размер тарифных льгот',
    short: 'На сколько пунктов фактическая средняя пошлина ниже ставки без льгот',
    aka: ['преференциальная маржа', 'преференции', 'льготы', 'preference margin', 'preferential tariff'],
    what: 'Разница между средней пошлиной без льгот и средней фактической. Обычно она тем больше, чем больше страна ввозит по льготным ставкам: из ЕАЭС, СНГ или по другим соглашениям.',
    when: 'Когда нужно понять, много ли на деле значат торговые соглашения страны.',
    limits: ['Это разность двух средних, а не измеренная экономия на пошлинах. Наборы товаров у них не всегда одинаковы, поэтому изредка разница выходит отрицательной.', 'Льгота считается полученной, хотя часть импортёров её не оформляет: для этого нужны документы о происхождении.', ...LIMITS],
    refs: ['anderson2005', 'wdi-tariff'],
    formula: r(v('PM', 'jt'), op('='), v('MFN', 'jt'), minus, v('AHS', 'jt')),
    where: [['MFN_jt', 'средняя пошлина страны j без льгот, веса по импорту'], ['AHS_jt', 'средняя фактическая пошлина с теми же весами']],
    controls: [ONE_SHEET('Страны', 12), YEARS],
    defaults: { countries: ['RUS', 'KAZ', 'BLR', 'KGZ', 'ARM'], years: [2012, 2021] },
    chart: 'line',
    sources: ['wb'],
    title: (p) => `Размер тарифных льгот: ${who(p)}, ${span(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [macro('A', CODE['mfn-w']), macro('B', CODE['applied-w'])], expr: 'A-B', unit: { k: 'pp' } }),
  },
  {
    id: 'tariff-pair',
    group: 'tariffs',
    name: 'Пошлина на товары одной страны',
    short: 'Какую пошлину разные страны берут с товаров выбранного поставщика',
    aka: ['двусторонний тариф', 'пошлина для Китая', 'доступ на рынок', 'bilateral tariff', 'market access', 'MAcMap', 'преференции'],
    what: 'Средняя ставка по всем товарам для одного поставщика, с учётом соглашений и льгот. Внутри ЕАЭС и СНГ она почти нулевая, для остальных стран своя.',
    when: 'Когда нужно увидеть, что дало соглашение, или сравнить, где товары страны встречают самую высокую пошлину.',
    limits: [
      'Это простое среднее: редкий товар весит столько же, сколько нефть. Поэтому число может отличаться от «Средней импортной пошлины» с весами.',
      'Срезы есть за 2010, 2013, 2016 и 2019 годы. Промежуточные годы мы не достраиваем, а более ранние не взяли: по СНГ там ошибки.',
      'Пошлина в рублях за килограмм или литр переведена в проценты по средним ценам, это оценка CEPII.',
      'Антидемпинговых и ответных пошлин, квот и санкций здесь нет.',
      'Нет пошлин, которые берут Туркменистан, Румыния, Болгария, Бельгия и ещё несколько стран. У Молдовы за 2013 год убраны числа: ставка на химию 6,5 % записана в источнике как 65 %. У Узбекистана за 2019 год там остались старые, более высокие ставки.',
    ],
    refs: ['guimbard2012', 'fontagne2022'],
    formula: r(v('τ', 'ijt'), op('='), frac(num('1'), id('K')), total('k', v('τ', 'ijkt'))),
    where: [['τ_ijkt', 'ставка страны j на товар k из страны i в году t, в процентах от цены'], ['K', 'число товаров: 5 052 субпозиции (6 знаков)']],
    controls: [ONE_SHEET('Кто берёт пошлину', 12), { k: 'partner', step: 'data', label: 'Чьи товары' }, YEARS],
    defaults: { countries: ['RUS', 'KAZ', 'KGZ', 'UZB', 'USA', 'DEU'], partner: 'CHN', years: [2012, 2024] },
    chart: 'line',
    sources: ['macmap'],
    title: (p) => `Пошлина на товары ${countryLabel(seller(p), 'g')}: ${who({ ...p, countries: p.countries.filter((c) => c !== seller(p)) })}`,
    compute: pairs,
  },
];
