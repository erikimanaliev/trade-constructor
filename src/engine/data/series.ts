import type { SourceId } from '../outcome';
import { USD, type Unit } from '../unit';
import { TOTAL, type Grid } from './grid';
import { NotAvailable, type Store } from './store';

/** Месячные ряды: торговля России по данным ЦБ, курсы, ставка, валюта расчётов, нефть. */
export interface SeriesInfo {
  id: string;
  label: string;
  /** Раздел в списке выбора */
  group: string;
  /** Что это и откуда, одним предложением */
  what: string;
  unit: Unit;
  source: SourceId;
  /** Как сворачивать месяцы в год: объёмы складывать, цены и ставки усреднять */
  agg: 'sum' | 'mean';
  /** С какого года есть данные */
  since: number;
}

const PERCENT: Unit = { k: 'percent' };
const TRADE_RU = 'Торговля России';
const SETTLE = 'Валюта расчётов';
const RATES = 'Курсы и ставка';

const fx = (cur: string, gen: string, unit: string, since: number, digits = 2): SeriesInfo => ({
  id: `fx.${cur}`, label: `Курс ${gen}`, group: RATES, unit: { k: 'num', label: `₽ за ${unit}`, digits }, source: 'cbr', agg: 'mean', since,
  what: `Рублей за ${unit}, официальный курс Банка России, среднее за месяц.`,
});
const settle = (flow: 'x' | 'm', cur: string, label: string, whose: string): SeriesInfo => ({
  id: `set.${flow}.${cur}`, label: `${label}: расчёты за ${flow === 'x' ? 'экспорт' : 'импорт'}`, group: SETTLE, unit: PERCENT, source: 'cbr', agg: 'mean', since: 2019,
  what: `Доля ${whose} в ${flow === 'x' ? 'поступлениях за экспорт' : 'перечислениях за импорт'} товаров и услуг России, Банк России.`,
});

export const SERIES: SeriesInfo[] = [
  { id: 'cbr.x', label: 'Экспорт товаров России', group: TRADE_RU, what: 'Экспорт товаров по методологии платёжного баланса, Банк России.', unit: USD, source: 'cbr', agg: 'sum', since: 1997 },
  { id: 'cbr.m', label: 'Импорт товаров России', group: TRADE_RU, what: 'Импорт товаров по методологии платёжного баланса, Банк России.', unit: USD, source: 'cbr', agg: 'sum', since: 1997 },
  { id: 'cbr.b', label: 'Торговый баланс России', group: TRADE_RU, what: 'Экспорт минус импорт товаров, Банк России.', unit: USD, source: 'cbr', agg: 'sum', since: 1997 },
  fx('USD', 'доллара США', 'доллар', 1997),
  fx('EUR', 'евро', 'евро', 1999),
  fx('CNY', 'юаня', 'юань', 1997),
  fx('KZT', 'тенге', 'тенге', 1997, 4),
  fx('BYN', 'белорусского рубля', 'белорусский рубль', 2016),
  fx('AMD', 'армянского драма', 'драм', 1997, 4),
  fx('KGS', 'киргизского сома', 'сом', 1997, 4),
  fx('UZS', 'узбекского сума', 'сум', 1997, 5),
  fx('TJS', 'таджикского сомони', 'сомони', 2000),
  fx('TMT', 'туркменского маната', 'туркменский манат', 2009),
  fx('AZN', 'азербайджанского маната', 'азербайджанский манат', 2006),
  fx('MDL', 'молдавского лея', 'лей', 1997),
  { id: 'key', label: 'Ключевая ставка', group: RATES, what: 'Ключевая ставка Банка России в среднем за месяц.', unit: PERCENT, source: 'cbr', agg: 'mean', since: 2013 },
  ...(['x', 'm'] as const).flatMap((f) => [
    settle(f, 'rub', 'Рубль', 'рубля'),
    settle(f, 'unf', 'Валюты недружественных стран', 'доллара, евро и других валют недружественных стран'),
    settle(f, 'oth', 'Прочие валюты', 'юаня и других валют'),
  ]),
  { id: 'brent', label: 'Нефть Brent', group: 'Сырьё', what: 'Цена барреля нефти Brent, среднее за месяц.', unit: { k: 'num', label: '$ за баррель', digits: 1 }, source: 'brent', agg: 'mean', since: 1990 },
];

export const SERIES_BY_ID = new Map(SERIES.map((s) => [s.id, s]));

export interface MonthRow {
  /** Первый месяц: «2012-01» */
  from: string;
  v: (number | null)[];
}

interface Trade {
  from: string;
  x: number[];
  m: number[];
}
interface Settlement {
  from: string;
  regions: Record<string, Record<string, (number | null)[]>>;
}

/** Ряд целиком, как он лежит в файле, в единицах из словаря. */
export async function readSeries(store: Store, code: string): Promise<MonthRow> {
  if (!SERIES_BY_ID.has(code)) throw new NotAvailable(`Месячного ряда «${code}» на сайте нет.`, 'Выберите ряд из списка.');
  const [head, a, b] = code.split('.');
  if (head === 'cbr') {
    // У ЦБ миллионы долларов, внутри расчётов всегда тысячи
    const f = await store.json<Trade>('cbr/trade.json');
    return { from: f.from, v: f.x.map((x, i) => (a === 'x' ? x : a === 'm' ? f.m[i] : x - f.m[i]) * 1000) };
  }
  if (head === 'fx') {
    const f = await store.json<{ from: string; cur: Record<string, { m: (number | null)[] }> }>('cbr/fx.json');
    if (!f.cur[a]) throw new NotAvailable(`Курса ${a} в данных Банка России нет.`, 'Выберите другую валюту.');
    return { from: f.from, v: f.cur[a].m };
  }
  if (head === 'set') {
    const f = (await store.json<Record<string, Settlement>>('cbr/settlement.json'))[a];
    return { from: f.from, v: f.regions['Всего'][b] };
  }
  if (head === 'key') {
    const f = await store.json<{ from: string; m: (number | null)[] }>('cbr/keyrate.json');
    return { from: f.from, v: f.m };
  }
  return store.json<MonthRow>('oil/brent.json');
}

export const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
export const monthLabel = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;

/** Таблица из одной строки по месяцам: только те месяцы выбранных лет, для которых ряд существует. */
export function monthGrid(r: MonthRow, years: [number, number], unit: Unit, what: string): Grid {
  const start = monthIndex(r.from);
  const a = Math.max(start, years[0] * 12);
  const b = Math.min(start + r.v.length - 1, years[1] * 12 + 11);
  if (b < a) throw new NotAvailable(`${what}: данные есть с ${monthLabel(start)} по ${monthLabel(start + r.v.length - 1)}, в выбранные годы они не попадают.`, 'Измените период.');
  const y = Float64Array.from({ length: b - a + 1 }, (_, t) => r.v[a - start + t] ?? NaN);
  return { axis: { kind: 'month', labels: Array.from(y, (_, t) => monthLabel(a + t)) }, dim: 'total', items: TOTAL, y, unit, rest: y, gaps: [], rows: y.length };
}

/** Месяцы выбранных лет, о которых ряд ничего не знает: для формулы, где такой пропуск заполняет другой блок */
export function blankSeries(code: string, [from, to]: [number, number]): Grid {
  const s = SERIES_BY_ID.get(code)!;
  const y = new Float64Array((to - from + 1) * 12).fill(NaN);
  return { axis: { kind: 'month', labels: Array.from(y, (_, t) => monthLabel(from * 12 + t)) }, dim: 'total', items: TOTAL, y, unit: s.unit, rest: y, gaps: [], rows: 0 };
}

export async function loadSeries(store: Store, code: string, years: [number, number]): Promise<Grid> {
  const r = await readSeries(store, code);
  const s = SERIES_BY_ID.get(code)!;
  return monthGrid(r, years, s.unit, s.label);
}
