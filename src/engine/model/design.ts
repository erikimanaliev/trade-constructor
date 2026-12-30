import type { FeKey, ModelColumn, Term } from '../recipe';
import type { Column } from '../stats/api';
import { reason, values, type Frame, type Lost } from './frame';
import { oldCode, sameTerm, termCode, termLabel } from './terms';
import type { DataKind } from './types';

/** Что подаётся в оценку: столбцы чисел без пропусков и учёт того, что ушло. */
export interface Design {
  col: ModelColumn;
  y: Float64Array;
  x: Column[];
  z: Column[];
  /** Имя столбца -> переменная и подпись */
  terms: Map<string, Term>;
  labels: Map<string, string>;
  yCode: string;
  yLabel: string;
  /** Какой строке набора соответствует наблюдение */
  rows: Int32Array;
  lost: Lost[];
  /** Сколько строк было в выборке до отсева */
  sample: number;
  season: boolean;
}

export const SEASON = Array.from({ length: 11 }, (_, k) => k + 2);

/** Сезонность это одиннадцать переменных: месяцы со второго по двенадцатый, сравнение с январём. */
export function spread(list: Term[]): Term[] {
  return list.flatMap((t) => (t.v === 'season' ? SEASON.map((m) => ({ v: `season.${m}` })) : [t]));
}

const isSeason = (t: Term) => t.v.startsWith('season.');

export function design(f: Frame, col: ModelColumn, names: Record<string, string> = {}): Design {
  const unique: Term[] = [];
  for (const t of spread(col.x)) if (!unique.some((u) => sameTerm(u, t)) && !sameTerm(t, col.y)) unique.push(t);
  // переменная модели сама себе инструментом быть не может
  const zs = (col.method === 'iv' ? (col.instruments ?? []) : []).filter((t, n, a) => a.findIndex((u) => sameTerm(u, t)) === n && ![col.y, ...unique].some((u) => sameTerm(u, t)));
  const all = [col.y, ...unique, ...zs];
  const data = all.map((t) => values(f, t));

  const keep = new Int32Array(f.n);
  const why = new Map<string, number>();
  let n = 0;
  let sample = 0;
  for (let r = 0; r < f.n; r++) {
    if (!f.inside[r]) continue;
    sample++;
    const bad = data.findIndex((a) => !Number.isFinite(a[r]));
    if (bad < 0) keep[n++] = r;
    else {
      const w = isSeason(all[bad]) ? 'нет данных' : reason(f, all[bad], r);
      why.set(w, (why.get(w) ?? 0) + 1);
    }
  }
  const rows = keep.slice(0, n);
  const pick = (a: Float64Array) => Float64Array.from(rows, (r) => a[r]);
  const terms = new Map<string, Term>();
  const labels = new Map<string, string>();
  const column = (t: Term, a: Float64Array): Column => {
    const name = codeOf(f, t);
    terms.set(name, t);
    labels.set(name, isSeason(t) ? `Месяц ${t.v.slice(7)}` : termLabel(f.kind, t, names));
    return { name, v: pick(a) };
  };
  return {
    col,
    y: pick(data[0]),
    x: unique.map((t, k) => column(t, data[1 + k])),
    z: zs.map((t, k) => column(t, data[1 + unique.length + k])),
    terms,
    labels,
    yCode: termCode(f.kind, col.y),
    yLabel: termLabel(f.kind, col.y, names),
    rows,
    lost: [...why].map(([w, k]) => ({ why: w, n: k })).sort((a, b) => b.n - a.n),
    sample,
    season: unique.some(isSeason),
  };
}

export const codeOf = (f: Frame, t: Term): string => (isSeason(t) ? `m${t.v.slice(7)}` : termCode(f.kind, t));

/**
 * Какие из переменных названы в списке. Имя столбца означает ровно этот столбец. В старых ссылках стоит код самой переменной
 * без преобразований: он означает её саму, а если в модели есть только её логарифм, лаг или квадрат, то их.
 */
export function named<T extends { name: string; t: Term }>(list: T[], ids: string[] = [], kind?: DataKind): T[] {
  const found = new Set<T>();
  for (const id of ids) {
    const now = list.filter((x) => x.name === id);
    // Раньше длинные имена сокращались иначе, и в старых ссылках стоят прежние
    const exact = now.length || !kind ? now : list.filter((x) => oldCode(kind, x.t) === id);
    const own = exact.length ? exact : list.filter((x) => x.t.v === id && !x.t.by);
    const plain = own.filter((x) => !x.t.ln && !x.t.sq && !x.t.d && !x.t.lag);
    for (const x of exact.length || !plain.length ? own : plain) found.add(x);
  }
  return list.filter((x) => found.has(x));
}

/** Номера групп для наблюдений, которые вошли в оценку. */
export const groupIds = (f: Frame, d: Design, key: FeKey): Int32Array => {
  const id = f.ids(key);
  return Int32Array.from(d.rows, (r) => id[r]);
};
