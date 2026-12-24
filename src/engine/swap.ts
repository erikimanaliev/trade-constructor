import { withYears } from './long';
import type { Recipe } from './recipe';

/** Замена, которую сайт предлагает рядом с предупреждением. Сама она ничего не меняет, только по нажатию. */
export interface Swap {
  label: string;
  years: [number, number];
  /** Посчитать по длинному ряду BACI, даже если расчёт начинается с 2012 года или позже */
  long?: boolean;
}

/** Меньше лет предлагать незачем: по ним не видно ни роста, ни перелома */
const FEW = 3;

/** Самый длинный отрезок без плохих лет. Предлагаем его, только если остаётся хотя бы треть выбранного. */
export function better([from, to]: [number, number], bad: Iterable<number>): Swap[] {
  const no = new Set(bad);
  let best: [number, number] | null = null;
  for (let a = from; a <= to; a++) {
    let b = a;
    while (b <= to && !no.has(b)) b++;
    if (b > a && (!best || b - a >= best[1] - best[0] + 1)) best = [a, b - 1];
    a = b;
  }
  if (!best) return [];
  const [a, b] = best;
  const n = b - a + 1;
  if (n < FEW || n * 3 < to - from + 1 || (a === from && b === to)) return [];
  return [{ label: a === from ? `Закончить ${b} годом` : b === to ? `Начать с ${a} года` : `Взять ${a}–${b} годы`, years: best }];
}

/**
 * То же для нескольких стран, у каждой свои плохие годы. Если общих хороших лет не осталось, по одной отставляем страны
 * с самыми большими пробелами: лучше ряд, чистый для остальных, чем никакого. Про отставленную страну предупреждение останется.
 */
export function betterFor(years: [number, number], lists: number[][]): Swap[] {
  const left = lists.filter((l) => l.length).sort((a, b) => a.length - b.length);
  for (; left.length; left.pop()) {
    const found = better(years, left.flat());
    if (found.length) return found;
  }
  return [];
}

/** Тот же расчёт с предложенной заменой. */
export function applySwap(r: Recipe, s: Swap): Recipe {
  const put = <T extends { years: [number, number]; long?: boolean }>(x: T): T => ({ ...withYears(x, s.years), ...(s.long ? { long: true } : {}) });
  const own = { ...r, title: undefined };
  if (own.mode === 'formula') return { ...own, sheet: put(own.sheet) };
  if (own.mode === 'model') return { ...own, model: { ...own.model, sample: put(own.model.sample) } };
  const p = put(own.p);
  return { ...own, p: p.base === undefined ? p : { ...p, base: Math.max(s.years[0], Math.min(s.years[1], p.base)) } };
}
