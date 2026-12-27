import { period } from '../format';
import { monthIndex, monthLabel, readSeries } from '../data/series';
import { NotAvailable, type Store } from '../data/store';
import { MAIN_FROM } from '../long';
import type { SourceId } from '../outcome';
import type { FeKey, ModelSpec, Term } from '../recipe';
import type { Frame } from './frame';
import { oneMonth, variable } from './vars';

const SPECIAL = new Set(['season', 'trend', 'event']);

/** Месячные ряды на общем отрезке. Месяцы внутри отрезка не выкидываем: пропуск виден как пропуск. */
export async function loadMonths(store: Store, spec: ModelSpec, need: Set<string>, back: number, progress?: (s: string) => void): Promise<Frame> {
  progress?.('Загружаю месячные ряды');
  const ids = [...need].filter((v) => !SPECIAL.has(v) && !v.startsWith('season') && !oneMonth(v));
  const got = new Map(
    await Promise.all(
      ids.map(async (v) => {
        const s = await readSeries(store, v);
        return [v, { from: monthIndex(s.from), v: s.v }] as const;
      }),
    ),
  );
  let first = spec.sample.months ? monthIndex(spec.sample.months[0]) : spec.sample.years[0] * 12;
  let last = spec.sample.months ? monthIndex(spec.sample.months[1]) : spec.sample.years[1] * 12 + 11;
  // Раньше ряды Банка России начинались с января 2012 года. Модели, которые начинаются тогда же или позже, более ранних
  // месяцев для сдвигов и разностей не берут: старые ссылки и готовые расчёты дают прежние числа
  const start = MAIN_FROM * 12;
  const floor = first >= start && ids.some((v) => variable('series', v).source === 'cbr') ? start : -Infinity;
  // Ряд, который входит только с лагом, может кончиться раньше: его последние месяцы ещё нужны следующим
  const early = new Map<string, number>();
  const look = (t: Term) => {
    early.set(t.v, Math.min(early.get(t.v) ?? Infinity, t.lag ?? 0));
    if (t.by) look(t.by);
  };
  for (const c of spec.cols ?? []) for (const t of [c.y, ...c.x, ...(c.instruments ?? [])]) look(t);
  for (const [id, s] of got) {
    const a = s.from + s.v.findIndex((v) => v !== null);
    const b = s.from + s.v.length - 1 - [...s.v].reverse().findIndex((v) => v !== null);
    first = Math.max(first, a);
    last = Math.min(last, b + (early.get(id) ?? 0));
  }
  if (first > last) throw new NotAvailable('У выбранных рядов нет общих месяцев', 'Выберите другой отрезок или уберите ряд, который начинается позже.');
  // Ряд мог начаться раньше остальных: его прежние месяцы нужны для сдвигов, а у остальных там останется пропуск
  const lo = Math.min(Math.max(first - back, floor), first);
  const n = last - lo + 1;
  const time = Int32Array.from({ length: n }, (_, r) => lo + r);
  const step = spec.event ? spec.event.year * 12 + (spec.event.month ?? 1) - 1 : 0;
  const make = (v: string): Float64Array => {
    if (v === 'trend') return Float64Array.from(time, (t) => t - first + 1);
    if (v === 'event') return Float64Array.from(time, (t) => (spec.event && t >= step ? 1 : 0));
    if (v.startsWith('season.')) return Float64Array.from(time, (t) => (t % 12 === Number(v.slice(7)) - 1 ? 1 : 0));
    const only = oneMonth(v);
    if (only) return Float64Array.from(time, (t) => (t === monthIndex(only) ? 1 : 0));
    const s = got.get(v);
    if (!s) throw new Error(`Ряд ${v} не загружен`);
    return Float64Array.from(time, (t) => s.v[t - s.from] ?? NaN);
  };
  const cache = new Map<string, Float64Array>();
  const sources = new Set<SourceId>(ids.map((v) => variable('series', v).source));
  return {
    kind: 'series',
    n,
    time,
    unit: new Int32Array(n),
    inside: Uint8Array.from(time, (t) => (t >= first ? 1 : 0)),
    raw: (v) => {
      let a = cache.get(v);
      if (!a) cache.set(v, (a = make(v)));
      return a;
    },
    ids: (k: FeKey) => {
      if (k === 't') return time;
      throw new Error('У месячных рядов нет фиксированных эффектов');
    },
    label: (r) => period(monthLabel(time[r]), true),
    period: (r) => monthLabel(time[r]),
    keys: [{ name: 'month', at: (r) => monthLabel(time[r]) }],
    lost: [],
    gaps: [],
    sources: [...sources],
    records: ids.length * (last - first + 1),
    span: [first, last],
  };
}
