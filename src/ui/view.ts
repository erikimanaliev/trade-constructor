import { and } from '@/engine/format';
import type { ColumnsResult, Outcome, TableResult } from '@/engine/outcome';
import type { Block, ChartKind, Recipe, Sheet, View } from '@/engine/recipe';
import { BY_ISO, expandCountries } from '@/engine/refs';
import { planSheet } from '@/engine/sheet';
import type { Mark, Series } from './charts/common';
import type { IconName } from './icons';

/** Какой график и какие строки показать. Числа здесь не меняются, только выбор. */
export const KINDS: Record<ChartKind, { label: string; icon: IconName; what: string }> = {
  line: { label: 'Линии', icon: 'line', what: 'Как менялось по годам' },
  area: { label: 'Области', icon: 'area', what: 'Сумма и её части' },
  share: { label: 'Доли', icon: 'share', what: 'Состав, где каждый год равен 100 %' },
  bar: { label: 'Столбцы', icon: 'bar', what: 'Сравнение строк за один период' },
  heat: { label: 'Карта', icon: 'heat', what: 'Все строки и годы сразу, цветом' },
  scatter: { label: 'Точки', icon: 'scatter', what: 'Два показателя против друг друга' },
  table: { label: 'Таблица', icon: 'table', what: 'Все числа' },
  coef: { label: 'Оценки', icon: 'coef', what: 'Коэффициенты с интервалами' },
  fit: { label: 'Факт и модель', icon: 'fit', what: 'Насколько модель похожа на данные' },
  irf: { label: 'Во времени', icon: 'irf', what: 'Реакция во времени' },
};

/** Название вида: по оси бывает не время, а квантили */
export const kindName = (k: ChartKind, out: Outcome) => (k === 'irf' && out.model?.paths?.[0]?.over ? out.model.paths[0].over : KINDS[k].label);

const ADD = new Set(['money', 'tons', 'share', 'count', 'people']);

export function kindsOf(out: Outcome): ChartKind[] {
  if (out.model) return [...(out.model.paths?.length ? (['irf'] as const) : []), ...(out.model.cols.some((c) => c.coefs.length) ? (['coef'] as const) : []), ...(out.model.fit ? (['fit'] as const) : []), 'table'];
  if (out.columns) return [...(out.columns.scatter ? (['scatter'] as const) : []), 'bar', 'table'];
  const t = out.table;
  if (!t?.axis.labels.length) return ['table'];
  if (t.axis.labels.length < 2) return ['bar', 'table'];
  let negative = false;
  for (const v of t.y) if (v < 0) negative = true;
  const parts = t.rows.length > 1 && !negative && ADD.has(t.unit.k) && !t.unit.label && !t.unit.apart && (t.dim === 'partner' || t.dim === 'product' || t.dim === 'part');
  const several = new Set(t.rows.map((r) => r.country ?? '')).size > 1;
  return ['line', ...(parts && !several ? (['area', 'share'] as const) : []), 'bar', ...(t.rows.length > 1 ? (['heat'] as const) : []), 'table'];
}

export function kindOf(out: Outcome, view: View, wish?: ChartKind): ChartKind {
  const list = kindsOf(out);
  return view.chart && list.includes(view.chart) ? view.chart : wish && list.includes(wish) ? wish : list[0];
}

const TOP: Partial<Record<ChartKind, number>> = { line: 6, area: 7, share: 7, bar: 12, heat: 14 };
export const topOf = (view: View, kind: ChartKind) => view.top ?? TOP[kind] ?? 12;

/** Последний период, где есть хоть одно число. */
export function lastPeriod(t: TableResult): number {
  const w = t.axis.labels.length;
  for (let c = w - 1; c >= 0; c--) for (let i = 0; i < t.rows.length; i++) if (Number.isFinite(t.y[i * w + c])) return c;
  return w - 1;
}

/** Строки среза, которые попадают на столбчатый график: на странице и в Excel они одни и те же. */
export function barsOf(c: ColumnsResult, view: View): { col: number; rows: number[] } {
  const w = c.cols.length;
  const col = Math.max(0, c.cols.findIndex((x) => x.id === (c.bar ?? c.sort)));
  const val = (i: number) => c.y[i * w + col];
  const all = c.rows.map((_, i) => i).filter((i) => Number.isFinite(val(i)));
  const top = topOf(view, 'bar');
  // Рисуем не тот столбец, по которому выбраны строки: порядок строк уже готов
  if (c.bar) return { col, rows: all.slice(0, top) };
  return { col, rows: all.sort((a, b) => Math.abs(val(b)) - Math.abs(val(a))).slice(0, top).sort((a, b) => val(b) - val(a)) };
}

/** Строки, которые человек отметил сам и которые ещё есть в ответе. Убрал товар из расчёта, и отметка о нём пропадает. */
export const picked = (t: TableResult, view: View): string[] => (view.rows ?? []).filter((id) => t.rows.some((r) => r.id === id));

export interface Chosen {
  /** Номера строк таблицы в порядке показа */
  rows: number[];
  hidden: number;
  /** Номер периода, по которому упорядочено */
  at: number;
}

export function choose(t: TableResult, view: View, kind: ChartKind): Chosen {
  const w = t.axis.labels.length;
  const known = view.at ? t.axis.labels.indexOf(view.at) : -1;
  const at = known >= 0 && (kind === 'bar' || kind === 'table') ? known : lastPeriod(t);
  const val = (i: number) => (Number.isFinite(t.y[i * w + at]) ? t.y[i * w + at] : -Infinity);
  const all = t.rows.map((_, i) => i);
  if (view.rows?.length) {
    const set = new Set(view.rows);
    const rows = all.filter((i) => set.has(t.rows[i].id));
    if (rows.length) return { rows: kind === 'bar' ? rows.sort((a, b) => val(b) - val(a)) : rows, hidden: t.rows.length - rows.length, at };
  }
  const top = topOf(view, kind);
  // Выбранные по одной страны стоят в том порядке, в каком их выбрали, если помещаются все
  const sorted = kind !== 'bar' && t.dim === 'country' && all.length <= top ? all : [...all].sort((a, b) => val(b) - val(a));
  const rows = sorted.slice(0, top).filter((i) => kind === 'heat' || t.y.subarray(i * w, (i + 1) * w).some(Number.isFinite));
  return { rows, hidden: t.rows.length - rows.length, at };
}

export const rowOf = (t: TableResult, i: number) => t.y.subarray(i * t.axis.labels.length, (i + 1) * t.axis.labels.length);

/** Сумма строк, которые не поместились: последний слой «Прочие». */
export function restOf(t: TableResult, shown: number[]): Float64Array | null {
  const w = t.axis.labels.length;
  const set = new Set(shown);
  if (set.size >= t.rows.length) return null;
  const out = new Float64Array(w).fill(NaN);
  t.rows.forEach((_, i) => {
    if (set.has(i)) return;
    for (let c = 0; c < w; c++) {
      const v = t.y[i * w + c];
      if (Number.isFinite(v)) out[c] = (Number.isFinite(out[c]) ? out[c] : 0) + v;
    }
  });
  return out.some((v) => v > 0) ? out : null;
}

export function seriesOf(t: TableResult, chosen: Chosen, kind: ChartKind, colour: (id: string) => string, grey: string): Series[] {
  const list: Series[] = chosen.rows.map((i) => ({ id: t.rows[i].id, label: t.rows[i].label, color: colour(t.rows[i].id), y: rowOf(t, i) }));
  if (kind === 'area' || kind === 'share') {
    const rest = restOf(t, chosen.rows);
    if (rest) list.push({ id: 'other', label: 'Прочие', color: grey, y: rest });
  }
  return list;
}

/** Блоки, которые участвуют в ответе: лишний блок в списке ни на что не влияет. Пока формула с ошибкой, берём все */
function usedBlocks(s: Sheet): Block[] {
  try {
    return planSheet(s).data;
  } catch {
    return s.blocks;
  }
}

/** Страны, чья собственная статистика лежит в основе расчёта. */
export function reporters(r: Recipe): string[] {
  const open = (list: string[]) => expandCountries(list.filter((t) => t !== 'all' && t !== 'world' && t !== 'this').map((t) => (t.startsWith('u:') ? `g:${t.slice(2)}` : t)));
  if (r.mode === 'indicator') return open(r.p.countries);
  if (r.mode === 'formula') {
    const trade = usedBlocks(r.sheet).filter((b) => b.kind === 'trade');
    return open([...(trade.some((b) => b.who === 'this') ? r.sheet.countries : []), ...trade.map((b) => b.who)]);
  }
  return [];
}

/** Годы, за которые страна сама не отчиталась: числа собраны из отчётов партнёров. */
export function mirrorYears(who: string[], reporting: Record<string, number[]> | null | undefined, from: number, to: number): { year: number; who: string[] }[] {
  if (!reporting || !who.length || who.length > 15) return [];
  const out: { year: number; who: string[] }[] = [];
  for (let y = from; y <= to; y++) {
    const list = reporting[String(y)];
    if (!list) continue;
    const silent = who.filter((iso) => !list.includes(BY_ISO.get(iso)?.c ?? -1));
    if (silent.length) out.push({ year: y, who: silent });
  }
  return out;
}

/** Серые полосы под графиком: годы, собранные по данным партнёров. */
export function marksOf(out: Outcome, of: Recipe, reporting: Record<string, number[]> | null | undefined): Mark[] {
  const t = out.table;
  if (!t || t.axis.kind !== 'year' || !out.sources.includes('baci')) return [];
  const who = reporters(of);
  const l = t.axis.labels;
  return mirrorMarks(mirrorYears(who, reporting, Number(l[0]), Number(l[l.length - 1])), who.length).filter((m) => !(m.from === l[0] && m.to === l[l.length - 1]));
}

export function mirrorMarks(years: { year: number; who: string[] }[], count: number): Mark[] {
  const out: Mark[] = [];
  for (const { year, who } of years) {
    const last = out[out.length - 1];
    const label = who.length === count ? 'по данным партнёров' : `${and(who.slice(0, 2).map((i) => BY_ISO.get(i)?.n ?? i))}${who.length > 2 ? ` и ещё ${who.length - 2}` : ''}: по данным партнёров`;
    if (last && last.label === label && Number(last.to) === year - 1) last.to = String(year);
    else out.push({ from: String(year), to: String(year), label });
  }
  // За десятки лет набор молчащих стран меняется много раз, и подписи легли бы друг на друга. Кто и когда, сказано в предупреждении
  if (out.length > 2) {
    const all: Mark[] = [];
    for (const m of out) {
      const last = all[all.length - 1];
      if (last && Number(last.to) === Number(m.from) - 1) last.to = m.to;
      else all.push({ ...m, label: 'часть по данным партнёров' });
    }
    return all;
  }
  // Отметка на весь ряд ничего не выделяет, об этом скажет предупреждение под графиком
  return out;
}
