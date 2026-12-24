import { op } from '../formula';
import { ONE_SHEET, macro, minus, r, span, total, v, who, YEARS } from './build';
import type { Control, Indicator } from './types';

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
  'За 2019 год значений нет: у Всемирного банка пошлины этого года завышены из-за ошибки в продуктах питания. Для США он даёт 13,8 % вместо 1,6 % в WITS. Убран и 2013 год у Молдавии: ставка на один год выросла вдвое и вернулась обратно.',
  'Данные выходят с задержкой в несколько лет, и по многим странам есть не каждый год.',
  'Антидемпинговые и ответные пошлины сюда не входят, в том числе пошлины торговой войны США и Китая.',
];

/** Средние пошлины стран по данным Всемирного банка. Пошлины между парами стран живут в гравитационной модели. */
export const TARIFF_INDICATORS: Indicator[] = [
  {
    id: 'tariff',
    group: 'tariffs',
    name: 'Средняя импортная пошлина',
    short: 'Сколько процентов от цены страна в среднем берёт на границе',
    aka: ['тариф', 'таможенная пошлина', 'РНБ', 'режим наибольшего благоприятствования', 'протекционизм', 'tariff', 'MFN', 'applied tariff', 'import duty'],
    what: 'Средняя ставка ввозной пошлины. Фактическая учитывает льготы: внутри ЕАЭС и СНГ она почти везде нулевая. Ставка без льгот это то, что платят остальные члены ВТО.',
    when: 'Когда нужно сравнить, насколько страны защищают свой рынок, или увидеть, как менялся тариф: например, у Киргизии и Армении после входа в ЕАЭС.',
    limits: ['Среднее с весами занижает защиту: товары с высокой пошлиной ввозят меньше, и вес у них маленький. Поэтому рядом смотрите простое среднее.', ...LIMITS],
    refs: ['anderson2005', 'wdi'],
    formula: r(v('τ', 'jt'), op('='), total('i,k', v('w', 'ijkt'), v('τ', 'ijkt'))),
    where: [['τ_ijkt', 'ставка страны j на товар k из страны i'], ['w_ijkt', 'доля этой поставки в импорте страны j; у простого среднего все товары равны']],
    controls: [ONE_SHEET('Страны', 12), KIND, YEARS],
    defaults: { countries: ['RUS', 'KAZ', 'KGZ', 'UZB', 'CHN'], years: [2012, 2022], variant: 'applied-w' },
    chart: 'line',
    sources: ['wb'],
    title: (p) => `${NAME[p.variant ?? 'applied-w'] ?? NAME['applied-w']}: ${who(p)}, ${span(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [macro('A', CODE[p.variant ?? 'applied-w'] ?? CODE['applied-w'])], expr: 'A', unit: { k: 'percent' } }),
  },
  {
    id: 'tariff-margin',
    group: 'tariffs',
    name: 'Размер тарифных льгот',
    short: 'На сколько пунктов соглашения снижают среднюю пошлину страны',
    aka: ['преференциальная маржа', 'преференции', 'льготы', 'preference margin', 'preferential tariff'],
    what: 'Разница между пошлиной без льгот и фактической. Чем она больше, тем больше страна ввозит беспошлинно: из ЕАЭС, СНГ или по другим соглашениям.',
    when: 'Когда нужно понять, много ли на деле значат торговые соглашения страны.',
    limits: ['Льгота считается полученной, хотя часть импортёров её не оформляет: для этого нужны документы о происхождении.', ...LIMITS],
    refs: ['anderson2005', 'wdi'],
    formula: r(v('PM', 'jt'), op('='), v('MFN', 'jt'), minus, v('AHS', 'jt')),
    where: [['MFN_jt', 'средняя пошлина страны j без льгот, веса по импорту'], ['AHS_jt', 'средняя фактическая пошлина с теми же весами']],
    controls: [ONE_SHEET('Страны', 12), YEARS],
    defaults: { countries: ['RUS', 'KAZ', 'BLR', 'KGZ', 'ARM'], years: [2012, 2022] },
    chart: 'line',
    sources: ['wb'],
    title: (p) => `Размер тарифных льгот: ${who(p)}, ${span(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [macro('A', CODE['mfn-w']), macro('B', CODE['applied-w'])], expr: 'A-B', unit: { k: 'pp' } }),
  },
];
