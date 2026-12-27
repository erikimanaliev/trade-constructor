import type { Gap } from '../data/grid';
import type { Note, SourceId } from '../outcome';
import type { FeKey, ModelColumn, Term } from '../recipe';
import { low } from './terms';
import type { DataKind } from './types';
import { variable } from './vars';

/** Сколько строк ушло и почему. */
export interface Lost {
  why: string;
  n: number;
}

/**
 * Набор наблюдений модели: строки это пара-год, страна-год или месяц. Переменные считаются по требованию.
 * Строки за годы до начала выборки тоже лежат здесь: из них берутся лаги и изменения. В оценку они не входят.
 */
export interface Frame {
  kind: DataKind;
  n: number;
  /** Год или номер месяца от начала */
  time: Int32Array;
  /** Номер пары или страны */
  unit: Int32Array;
  /** Строка входит в выборку, а не только нужна для лагов */
  inside: Uint8Array;
  raw(v: string): Float64Array;
  /** Номера групп для эффектов и ошибок */
  ids(key: FeKey): Int32Array;
  /** Подпись строки: «Россия → Китай, 2019» */
  label(r: number): string;
  /** Подпись периода */
  period(r: number): string;
  /** Столбцы-ключи для выгрузки: экспортёр, импортёр, год */
  keys: { name: string; at(r: number): string | number }[];
  /** Отсев до всяких переменных: пары, о которых никто не отчитался, и так далее */
  lost: Lost[];
  gaps: Gap[];
  sources: SourceId[];
  /** Сколько записей прочитано из источников */
  records: number;
  /** Последний год соглашений в данных, если выборка идёт дальше */
  carried?: number;
  /** За какие годы выборки есть пошлины, если они нужны модели */
  tariffs?: number[];
  /** Пара или страна, которой касается событие */
  treated?: Uint8Array;
  /** Страны из условий модели, которые за эти годы сами не отчитались */
  silent?: { iso: string; years: string }[];
  /** Чьи отчёты за эти годы не вошли в BACI, потому что сданы в старых кодах */
  late?: Note[];
  /** Первый и последний год выборки или номера месяцев */
  span: [number, number];
  /** То же для каждого столбца: годы, за которые есть все его переменные */
  own?: Map<ModelColumn, [number, number]>;
}

const prevCache = new WeakMap<Frame, Map<number, Int32Array>>();

/** Номер строки той же пары или страны lag периодов назад, -1 если её нет. */
export function prev(f: Frame, lag: number): Int32Array {
  let m = prevCache.get(f);
  if (!m) prevCache.set(f, (m = new Map()));
  let out = m.get(lag);
  if (out) return out;
  const at = new Map<number, number>();
  const key = (r: number, back: number) => f.unit[r] * 4096 + f.time[r] - f.time[0] + 2048 - back;
  for (let r = 0; r < f.n; r++) at.set(key(r, 0), r);
  out = Int32Array.from({ length: f.n }, (_, r) => at.get(key(r, lag)) ?? -1);
  m.set(lag, out);
  return out;
}

const shift = (f: Frame, a: Float64Array, lag: number) => {
  const p = prev(f, lag);
  return Float64Array.from(p, (q) => (q < 0 ? NaN : a[q]));
};

/** Переменная со всеми преобразованиями. */
export function values(f: Frame, t: Term): Float64Array {
  let a = f.raw(t.v);
  if (t.ln) a = a.map((v) => (v > 0 ? Math.log(v) : NaN));
  if (t.sq) a = a.map((v) => v * v);
  if (t.d) {
    const b = shift(f, a, 1);
    a = a.map((v, r) => v - b[r]);
  }
  if (t.lag) a = shift(f, a, t.lag);
  if (t.by) {
    const b = values(f, t.by);
    a = a.map((v, r) => v * b[r]);
  }
  return a;
}

/** Почему у этой строки нет значения. */
export function reason(f: Frame, t: Term, r: number): string {
  const v = f.raw(t.v)[r];
  const name = variable(f.kind, t.v).label;
  if (Number.isNaN(v)) return `нет данных: ${low(name)}`;
  if (t.ln && v <= 0) return t.v === 'v' ? 'торговли не было, а у нуля нет логарифма' : `ноль или минус под логарифмом: ${low(name)}`;
  if (t.by && Number.isFinite(values1(f, t, r))) return reason(f, t.by, r);
  return 'нет прошлых периодов для изменения или лага';
}

/** Значение без множителя: нужно только для объяснения пропуска */
function values1(f: Frame, t: Term, r: number): number {
  if (!t.lag && !t.d) return 0;
  const p = prev(f, (t.lag ?? 0) + (t.d ? 1 : 0))[r];
  return p < 0 ? NaN : f.raw(t.v)[p];
}
