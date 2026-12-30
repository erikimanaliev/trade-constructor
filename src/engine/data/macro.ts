import { told } from '@/i18n/data';
import { en } from '@/i18n/t';
import { countryLabel, expandCountries } from '../refs';
import { USD, type Unit } from '../unit';
import { TOTAL, yearAxis, type Grid } from './grid';
import { NotAvailable, type Store } from './store';

/** Показатели Всемирного банка: одна строка на страну и год. Пропуск остаётся пропуском, соседними годами не заполняется. */
export interface MacroInfo {
  name: string;
  unit: string;
  group?: string;
  from?: number;
  to?: number;
  countries?: number;
  money?: boolean;
}

interface MacroFile {
  from: number;
  to: number;
  v: Record<string, (number | null)[]>;
}

/** Единицы остаются русскими: по ним ниже узнаётся вид показателя. */
export const macroNames = (v: Record<string, MacroInfo>) => (en() ? Object.fromEntries(Object.entries(v).map(([k, i]) => [k, { ...i, name: told(i.name), group: i.group && told(i.group) }])) : v);
export const readMacroIndex = async (s: Store) => macroNames(await s.json<Record<string, MacroInfo>>('wb/index.json'));

/** Объёмы и число людей складываются по странам, а доли, темпы и индексы нет. */
const ADDITIVE = new Set([
  'NY.GDP.MKTP.CD', 'NY.GDP.MKTP.KD', 'SP.POP.TOTL', 'SL.TLF.TOTL.IN', 'TX.VAL.MRCH.CD.WT', 'TM.VAL.MRCH.CD.WT',
  'BX.GSR.NFSV.CD', 'BM.GSR.NFSV.CD', 'BX.GSR.GNFS.CD', 'BX.TRF.PWKR.CD.DT', 'BM.TRF.PWKR.CD.DT', 'BX.KLT.DINV.CD.WD', 'BM.KLT.DINV.CD.WD',
]);

/** Чистые прямые инвестиции: за год могли вывести больше, чем вложили, тогда число меньше нуля. */
export const NET_FDI = { in: 'BX.KLT.DINV.CD.WD', out: 'BM.KLT.DINV.CD.WD' } as const;

/** Доллары переводятся в тысячи, как вся торговля: тогда долю торговли в ВВП можно считать простым делением. */
export function macroUnit(i: MacroInfo): { unit: Unit; div: number } {
  if (i.money || i.unit.startsWith('долл. США')) {
    const base = /(\d{4}) года$/.exec(i.unit)?.[1];
    return { unit: base ? { ...USD, base: Number(base) } : USD, div: 1000 };
  }
  if (i.unit === 'чел.') return { unit: { k: 'people' }, div: 1 };
  if (i.unit.startsWith('%')) return { unit: { k: 'percent' }, div: 1 };
  if (i.unit.endsWith('= 100')) return { unit: { k: 'index' }, div: 1 };
  return { unit: { k: 'num', label: told(i.unit), digits: i.unit.includes('долл.') ? 0 : 2 }, div: 1 };
}

export async function loadMacro(store: Store, code: string, who: string, years: [number, number]): Promise<Grid> {
  const index = await readMacroIndex(store);
  const info = index[code];
  if (!info) throw new NotAvailable(`Показателя ${code} на сайте нет.`, 'Выберите показатель из списка.');
  const group = who === 'world' || /^[gu]:/.test(who);
  if (group && !ADDITIVE.has(code))
    throw new NotAvailable(
      `«${info.name}» нельзя сложить по странам: ${countryLabel(who)} как одно целое для этого показателя не считается.`,
      'Возьмите страны по отдельности или показатель, который складывается: ВВП, население.',
    );
  const file = await store.json<MacroFile>(`wb/${code}.json`);
  const { unit, div } = macroUnit(info);
  const [from, to] = years;
  const list = who === 'world' ? Object.keys(file.v) : expandCountries([who]);
  // Для группы нужны все участники, для мира почти все: иначе сумма упала бы только из-за пропуска
  const need = who === 'world' ? Math.ceil(list.length * 0.9) : list.length;
  let rows = 0;
  const y = Float64Array.from({ length: to - from + 1 }, (_, t) => {
    let sum = 0;
    let n = 0;
    for (const i of list) {
      const v = file.v[i]?.[from + t - file.from];
      if (v === null || v === undefined) continue;
      sum += v / div;
      n++;
    }
    rows += n;
    return n && n >= need ? sum : NaN;
  });
  return { axis: yearAxis(from, to), dim: 'total', items: TOTAL, y, unit, rest: y, gaps: [], rows };
}
