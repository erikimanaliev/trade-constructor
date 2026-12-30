import { fmt } from '../format';
import { NotAvailable, type Store } from '../data/store';
import { oldCodes } from '../data/reporting';
import { readMeta, readReporting } from '../data/trade';
import type { FeKey, ModelSpec, Term } from '../recipe';
import { COUNTRIES } from '../refs';
import type { Frame, Lost } from './frame';
import { isoSet } from './pairs';
import { variable } from './vars';

interface Wb {
  from: number;
  to: number;
  v: Record<string, (number | null)[]>;
}

const SPECIAL = new Set(['trend', 'event']);
const POP = 'SP.POP.TOTL';

/** Страны по годам: показатели Всемирного банка и индексы, посчитанные по BACI. */
export async function loadPanel(store: Store, spec: ModelSpec, need: Set<string>, back: number, progress?: (s: string) => void): Promise<Frame> {
  const s = spec.sample;
  const baci = [...need].filter((v) => !SPECIAL.has(v) && variable('panel', v).source === 'baci');
  const codes = new Set([...need].filter((v) => !SPECIAL.has(v) && variable('panel', v).source === 'wb'));
  if (s.minPop) codes.add(POP);
  progress?.('Загружаю показатели стран');
  const [meta, reporting, idx, macro] = await Promise.all([
    readMeta(store),
    baci.length ? readReporting(store) : null,
    baci.length ? store.parquet('baci/w/panel.parquet') : null,
    Promise.all([...codes].map(async (c) => [c, await store.json<Wb>(`wb/${c}.json`)] as const)).then((x) => new Map(x)),
  ]);

  // Годы, за которые есть все переменные столбца. Столбцы друг другу выборку не укорачивают: общие границы это самые широкие из них
  const bounds = (terms: Term[]): [number, number] => {
    let [a, b] = s.years;
    const look = (v: string, lag: number) => {
      if (SPECIAL.has(v)) return;
      const w = macro.get(v);
      a = Math.max(a, w ? w.from : meta.years[0]);
      // Прошлое значение известно ещё lag лет после того, как сам ряд кончился
      b = Math.min(b, (w ? w.to : meta.years[1]) + lag);
    };
    for (const t of terms) for (let u: Term | undefined = t; u; u = u.by) look(u.v, u.lag ?? 0);
    if (s.minPop) look(POP, 0);
    return [a, b];
  };
  const own = new Map(spec.cols.map((c) => [c, bounds([c.y, ...(spec.task === 'synth' ? [] : [...c.x, ...(c.instruments ?? [])])])] as const));
  const full = [...own.values()].filter(([a, b]) => a <= b);
  const first = Math.min(...full.map(([a]) => a));
  const last = Math.max(...full.map(([, b]) => b));
  if (full.length < own.size) throw new NotAvailable('У выбранных переменных нет общих лет', idx ? `Показатели по торговле есть за ${meta.years[0]}–${meta.years[1]} годы.` : 'Выберите другие годы.');
  const lo = first - back;
  const T = last - lo + 1;

  const only = isoSet(s.countries);
  let list = COUNTRIES.filter((c) => !only || only.has(c.i));
  const all = list.length;
  if (s.minPop) {
    const w = macro.get(POP)!;
    list = list.filter((c) => {
      const p = (w.v[c.i] ?? []).slice(0, last - w.from + 1).filter((v): v is number => v !== null);
      return p.length > 0 && p[p.length - 1] >= s.minPop! * 1e6;
    });
  }
  if (!list.length) throw new NotAvailable('Под этот отбор не попала ни одна страна', 'Уберите часть условий.');
  const C = list.length;
  const n = C * T;
  const unit = Int32Array.from({ length: n }, (_, r) => Math.floor(r / T));
  const time = Int32Array.from({ length: n }, (_, r) => lo + (r % T));
  const inside = Uint8Array.from(time, (t) => (t >= first ? 1 : 0));

  const at = new Map(list.map((c, k) => [c.c, k]));
  const ec = isoSet(spec.event?.countries);
  const hit = list.map((c) => (spec.event && (!ec || ec.has(c.i)) ? 1 : 0));

  /**
   * Отчёт страны сдан в кодах старше HS2012, и BACI видит только часть её торговли: без партнёров, которые тоже молчат.
   * Набор товаров выходит беднее, чем на самом деле, поэтому такой год в модель не берём.
   */
  const partial = (c: number, year: number) => !!reporting?.old?.[year]?.includes(c);
  /** Доля партнёра, когда за год не отчиталась ни страна, ни он: BACI их торговли не видит, и в файле стоит ноль вместо пропуска */
  const other = (v: string) => (v === 'rux' || v === 'rum' ? 643 : v === 'cnx' || v === 'cnm' ? 156 : 0);
  const silent = (c: number, year: number) => !!reporting?.years[year] && !reporting.years[year].includes(c);
  const make = (v: string): Float64Array => {
    if (v === 'trend') return Float64Array.from(time, (t) => t - first + 1);
    if (v === 'event') return Float64Array.from(time, (t, r) => (hit[unit[r]] && t >= spec.event!.year ? 1 : 0));
    const out = new Float64Array(n).fill(NaN);
    const w = macro.get(v);
    if (w) {
      list.forEach((c, k) => {
        const a = w.v[c.i];
        if (a) for (let t = 0; t < T; t++) out[k * T + t] = a[lo + t - w.from] ?? NaN;
      });
      return out;
    }
    const col = idx![v] as ArrayLike<number | null> | undefined;
    if (!col) throw new NotAvailable(`В файле показателей стран нет столбца ${v}`);
    for (let r = 0; r < idx!.c.length; r++) {
      const k = at.get(idx!.c[r]);
      const t = idx!.t[r] + meta.baseYear - lo;
      if (k !== undefined && t >= 0 && t < T && !partial(idx!.c[r], lo + t)) out[k * T + t] = other(v) && !col[r] && silent(idx!.c[r], lo + t) && silent(other(v), lo + t) ? NaN : (col[r] ?? NaN);
    }
    return out;
  };
  const cache = new Map<string, Float64Array>();
  const lost: Lost[] = [];
  if (all > C) lost.push({ why: `в стране меньше ${fmt(s.minPop, 3)} млн жителей или нет данных о населении`, n: (all - C) * (last - first + 1) });
  return {
    kind: 'panel',
    n,
    time,
    unit,
    inside,
    raw: (v) => {
      let a = cache.get(v);
      if (!a) cache.set(v, (a = make(v)));
      return a;
    },
    ids: (k: FeKey) => {
      if (k === 'c') return unit;
      if (k === 't') return time;
      throw new Error(`У панели стран нет группировки ${k}`);
    },
    label: (r) => `${list[unit[r]].n}, ${time[r]}`,
    period: (r) => String(time[r]),
    keys: [
      { name: 'country', at: (r) => list[unit[r]].i },
      { name: 'year', at: (r) => time[r] },
    ],
    lost,
    gaps: [],
    sources: [...(codes.size ? (['wb'] as const) : []), ...(baci.length || need.has('event') ? (['baci'] as const) : [])],
    records: n,
    treated: spec.event ? Uint8Array.from(unit, (u) => hit[u]) : undefined,
    late: reporting ? oldCodes(reporting, list.map((c) => c.i), [first, last], true) : undefined,
    span: [first, last],
    own,
  };
}
