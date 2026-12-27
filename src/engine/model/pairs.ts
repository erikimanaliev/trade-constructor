import { fmt } from '../format';
import { NotAvailable, type Store } from '../data/store';
import { oldCodes, silentYears } from '../data/reporting';
import { readMeta, readReporting } from '../data/trade';
import type { FeKey, ModelSpec } from '../recipe';
import { years } from '../format';
import { BROADS, BY_CODE, expandCountries, FOCUS } from '../refs';
import type { Frame, Lost } from './frame';
import { readTariffs, TARIFF_YEARS } from '../data/tariffs';
import { inClub, type Club, type Members } from './members';

interface Wb {
  from: number;
  to: number;
  v: Record<string, (number | null)[]>;
}

/** Какой показатель Всемирного банка нужен переменной пары */
const MACRO: Record<string, string> = { gdp: 'NY.GDP.MKTP.CD', gdppc: 'NY.GDP.PCAP.CD', pop: 'SP.POP.TOTL', remote: 'NY.GDP.MKTP.CD' };
const macroOf = (v: string) => MACRO[v.replace(/_[od]$/, '')];

export const isoSet = (list?: string[]): Set<string> | null => {
  const out = expandCountries((list ?? []).filter((x) => x !== 'all').map((x) => x.replace(/^u:/, 'g:')));
  return out.length ? new Set(out) : null;
};

/** Для этих территорий CEPII не знает ни языков, ни общей метрополии: пропуск, а не «нет» */
const UNKNOWN_TIES = new Set(['ASM', 'BES', 'CUW', 'GUM', 'IOT', 'LIE', 'MCO', 'MYT', 'SXM', 'VAT']);
const TIES = new Set(['lang', 'lang9', 'comcol']);

/** У этих пар CEPII оставляет поле об общем колонизаторе пустым, а в подготовленном файле там ноль */
const UNKNOWN_SIBLINGS = new Set(['CHN-HKG', 'HKG-CHN', 'CHN-TWN', 'TWN-CHN', 'ISR-PSE', 'PSE-ISR']);

/** Последний год, за который CEPII сообщает о соглашениях */
export const FTA_LAST = 2021;
const FTA_FIRST = 1995;
/** Действовало ли между парой торговое соглашение: в числе deals по биту на год с 1995 по 2021 */
export const dealIn = (bits: number, year: number) => (bits >>> (Math.min(year, FTA_LAST) - FTA_FIRST)) & 1;

/**
 * Пары стран по годам. Строка есть, если хотя бы одна из двух стран отчиталась за этот год:
 * тогда пустая клетка означает настоящий ноль. Если не отчитался никто, пара за этот год исключается.
 */
export async function loadPairs(store: Store, spec: ModelSpec, need: Set<string>, back: number, progress?: (s: string) => void): Promise<Frame> {
  const s = spec.sample;
  const meta = await readMeta(store);
  const first = Math.max(s.years[0], meta.years[0]);
  const last = Math.min(s.years[1], meta.years[1]);
  if (first > last) throw new NotAvailable(`Торговля пар стран есть за ${meta.years[0]}–${meta.years[1]} годы`, 'Выберите годы из этого отрезка.');
  const lo = Math.max(meta.years[0], first - back);
  const T = last - lo + 1;
  progress?.(T > 1 ? `Загружаю торговлю всех пар стран за ${lo}–${last} годы` : `Загружаю торговлю всех пар стран за ${lo} год`);

  const codes = new Set([...need].map(macroOf).filter(Boolean));
  if (s.minPop) codes.add(MACRO.pop);
  const [P, reporting, blocs, duties, flows, macro] = await Promise.all([
    store.parquet('gravity/pairs.parquet'),
    readReporting(store),
    need.has('wto') || need.has('eu') ? store.json<Members>('gravity/members.json') : undefined,
    need.has('tariff') ? readTariffs(store) : undefined,
    Promise.all(Array.from({ length: T }, (_, t) => store.parquet(`baci/w/matrix/${lo + t}.parquet`))),
    Promise.all([...codes].map(async (c) => [c, await store.json<Wb>(`wb/${c}.json`)] as const)).then((x) => new Map(x)),
  ]);

  // страны пронумерованы подряд: так массивы получаются короткими
  const N = P.i.length;
  const at = new Int16Array(1000).fill(-1);
  const isos: string[] = [];
  const names: string[] = [];
  for (const side of [P.i, P.j])
    for (let p = 0; p < N; p++) {
      const c = side[p];
      if (at[c] >= 0) continue;
      const ref = BY_CODE.get(c);
      if (!ref) continue;
      at[c] = isos.length;
      isos.push(ref.i);
      names.push(ref.n);
    }
  const C = isos.length;
  const pi = Int16Array.from({ length: N }, (_, p) => at[P.i[p]]);
  const pj = Int16Array.from({ length: N }, (_, p) => at[P.j[p]]);
  const pairAt = new Int32Array(C * C).fill(-1);
  for (let p = 0; p < N; p++) if (pi[p] >= 0 && pj[p] >= 0) pairAt[pi[p] * C + pj[p]] = p;

  const goods = new Set((s.goods ?? []).map((g) => BROADS.findIndex((b) => b.id === g.replace(/^b:/, ''))));
  const value = new Float64Array(N * T);
  let records = 0;
  flows.forEach((f, t) => {
    for (let r = 0; r < f.v.length; r++) {
      if (goods.size && !goods.has(f.g[r])) continue;
      const a = at[f.i[r]] ?? -1;
      const b = at[f.j[r]] ?? -1;
      const p = a < 0 || b < 0 ? -1 : pairAt[a * C + b];
      if (p < 0) continue;
      value[p * T + t] += f.v[r];
      records++;
    }
  });

  const wb = (code: string) => {
    const w = macro.get(code)!;
    const out = new Float64Array(C * T).fill(NaN);
    for (let c = 0; c < C; c++) {
      const list = w.v[isos[c]];
      if (list) for (let t = 0; t < T; t++) out[c * T + t] = list[lo + t - w.from] ?? NaN;
    }
    return out;
  };

  const from = isoSet(s.from);
  const to = isoSet(s.to);
  const small = new Set<number>();
  if (s.minPop) {
    const w = macro.get(MACRO.pop)!;
    isos.forEach((iso, c) => {
      const list = (w.v[iso] ?? []).slice(0, last - w.from + 1).filter((v): v is number => v !== null);
      if (!list.length || list[list.length - 1] < s.minPop! * 1e6) small.add(c);
    });
  }

  const unit = new Int32Array(N * T);
  const time = new Int32Array(N * T);
  const inside = new Uint8Array(N * T);
  const flow = new Float64Array(N * T);
  const reported = Array.from({ length: T }, (_, t) => {
    const r = new Uint8Array(C);
    for (const c of reporting.years[String(lo + t)] ?? []) if (at[c] >= 0) r[at[c]] = 1;
    return r;
  });
  let n = 0;
  let unknown = 0;
  let tiny = 0;
  for (let p = 0; p < N; p++) {
    const i = pi[p];
    const j = pj[p];
    if (i < 0 || j < 0 || (from && !from.has(isos[i])) || (to && !to.has(isos[j]))) continue;
    const drop = small.has(i) || small.has(j);
    for (let t = 0; t < T; t++) {
      const v = value[p * T + t];
      const sample = lo + t >= first;
      if (drop) {
        if (sample) tiny++;
        continue;
      }
      if (!v && ((!reported[t][i] && !reported[t][j]) || reporting.within?.(isos[i], lo + t) || reporting.within?.(isos[j], lo + t))) {
        if (sample) unknown++;
        continue;
      }
      unit[n] = p;
      time[n] = lo + t;
      inside[n] = sample ? 1 : 0;
      flow[n] = v;
      n++;
    }
  }
  if (!n) throw new NotAvailable('Под этот отбор не попала ни одна пара стран', 'Уберите часть условий.');

  const U = unit.slice(0, n);
  const Y = time.slice(0, n);
  const I = Int32Array.from(U, (p) => pi[p]);
  const J = Int32Array.from(U, (p) => pj[p]);
  const each = (f: (r: number) => number) => Float64Array.from({ length: n }, (_, r) => f(r));
  const pairCol = (name: string) => {
    const c = P[name] as ArrayLike<number | null> | undefined;
    if (!c) throw new NotAvailable(`В файле гравитационных данных нет столбца ${name}`);
    if (name === 'sibling') return each((r) => (UNKNOWN_SIBLINGS.has(`${isos[I[r]]}-${isos[J[r]]}`) ? NaN : (c[U[r]] ?? NaN)));
    if (!TIES.has(name)) return each((r) => c[U[r]] ?? NaN);
    return each((r) => (UNKNOWN_TIES.has(isos[I[r]]) || UNKNOWN_TIES.has(isos[J[r]]) ? NaN : (c[U[r]] ?? NaN)));
  };
  const country = (code: string, side: Int32Array) => {
    const a = wb(code);
    return each((r) => a[side[r] * T + Y[r] - lo]);
  };
  const club = (id: Club) => {
    const m = new Uint8Array(C * T);
    for (let c = 0; c < C; c++) for (let t = 0; t < T; t++) m[c * T + t] = inClub(id, isos[c], lo + t, blocs) ? 1 : 0;
    return each((r) => m[I[r] * T + Y[r] - lo] & m[J[r] * T + Y[r] - lo]);
  };
  /** Средняя дальность до рынков с весами по ВВП, отдельно за каждый год */
  const remote = (side: Int32Array) => {
    const gdp = wb(MACRO.gdp);
    const top = new Float64Array(C * T);
    const all = new Float64Array(C * T);
    for (let p = 0; p < N; p++) {
      if (pi[p] < 0 || pj[p] < 0) continue;
      for (let t = 0; t < T; t++) {
        const g = gdp[pj[p] * T + t];
        if (!(g > 0)) continue;
        top[pi[p] * T + t] += g * P.dist[p];
        all[pi[p] * T + t] += g;
      }
    }
    return each((r) => top[side[r] * T + Y[r] - lo] / all[side[r] * T + Y[r] - lo]);
  };
  const fta = () => {
    const bits = P.deals;
    return each((r) => dealIn(bits[U[r]], Y[r]));
  };
  const tariff = () => {
    const T0 = duties!;
    const out = new Float64Array(n).fill(NaN);
    const rate = new Map<number, number>();
    for (let k = 0; k < T0.t.length; k++) {
      const p = at[T0.i[k]] < 0 || at[T0.j[k]] < 0 ? -1 : pairAt[at[T0.i[k]] * C + at[T0.j[k]]];
      if (p >= 0 && T0.y[k] >= lo && T0.y[k] <= last) rate.set(p * T + T0.y[k] - lo, 1 + T0.t[k] / 100);
    }
    for (let r = 0; r < n; r++) out[r] = rate.get(U[r] * T + Y[r] - lo) ?? NaN;
    return out;
  };
  const ef = isoSet(spec.event?.from);
  const et = isoSet(spec.event?.to);
  const treatedPair = (r: number) => (spec.event && (!ef || ef.has(isos[I[r]])) && (!et || et.has(isos[J[r]])) ? 1 : 0);

  const make = (v: string): Float64Array => {
    switch (v) {
      case 'v':
        return flow.slice(0, n);
      case 'gdp_o':
      case 'gdppc_o':
      case 'pop_o':
        return country(macroOf(v), I);
      case 'gdp_d':
      case 'gdppc_d':
      case 'pop_d':
        return country(macroOf(v), J);
      case 'remote_o':
        return remote(I);
      case 'remote_d':
        return remote(J);
      case 'fta':
        return fta();
      case 'tariff':
        return tariff();
      case 'eaeu':
      case 'cis':
      case 'exussr':
      case 'wto':
      case 'eu':
        return club(v);
      case 'event':
        return each((r) => (treatedPair(r) && Y[r] >= spec.event!.year ? 1 : 0));
      default:
        return pairCol(v);
    }
  };
  const cache = new Map<string, Float64Array>();
  const raw = (v: string) => {
    let a = cache.get(v);
    if (!a) cache.set(v, (a = make(v)));
    return a;
  };
  const idOf: Record<string, () => Int32Array> = {
    i: () => I,
    j: () => J,
    t: () => Y,
    it: () => I.map((c, r) => c * T + Y[r] - lo),
    jt: () => J.map((c, r) => c * T + Y[r] - lo),
    ij: () => U,
  };

  /** Страны, которые важны для вопроса: о них говорим, если они молчали */
  const key = [...new Set([from, to, ef, et].flatMap((x) => (x && x.size <= 30 ? [...x] : [])).concat(FOCUS))].filter((iso) => isos.includes(iso) && (!from || !to || from.has(iso) || to.has(iso)));
  const span = Array.from({ length: last - first + 1 }, (_, t) => first + t);
  const silent = key.map((iso) => ({ iso, list: silentYears(reporting, iso, span) })).filter((x) => x.list.length);

  const lost: Lost[] = [];
  if (unknown) lost.push({ why: 'ни одна из двух стран не отчиталась за этот год', n: unknown });
  if (tiny) lost.push({ why: `в одной из стран меньше ${fmt(s.minPop, 3)} млн жителей или нет данных о населении`, n: tiny });
  return {
    kind: 'pairs',
    n,
    time: Y,
    unit: U,
    inside: inside.slice(0, n),
    raw,
    ids: (k: FeKey) => {
      if (!idOf[k]) throw new Error(`У пар стран нет группировки ${k}`);
      return idOf[k]();
    },
    label: (r) => `${names[I[r]]} → ${names[J[r]]}${T > 1 ? `, ${Y[r]}` : ''}`,
    period: (r) => String(Y[r]),
    keys: [
      { name: 'exporter', at: (r) => isos[I[r]] },
      { name: 'importer', at: (r) => isos[J[r]] },
      { name: 'year', at: (r) => Y[r] },
    ],
    treated: spec.event ? Uint8Array.from({ length: n }, (_, r) => treatedPair(r)) : undefined,
    lost,
    gaps: [],
    sources: ['baci', 'gravity', ...(duties ? (['macmap'] as const) : []), ...(codes.size ? (['wb'] as const) : [])],
    records,
    silent: silent.map((x) => ({ iso: x.iso, years: years(x.list) })),
    late: oldCodes(reporting, key, [first, last]),
    carried: need.has('fta') && last > FTA_LAST ? FTA_LAST : undefined,
    tariffs: duties && TARIFF_YEARS.filter((y) => y >= first && y <= last),
    span: [first, last],
  };
}
