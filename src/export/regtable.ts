import { fmt, NBSP } from '@/engine/format';
import type { Coef, FitColumn, TestResult } from '@/engine/outcome';

/** Таблица регрессии, как в статьях: коэффициент, под ним ошибка в скобках, внизу строки со статистикой. */
export interface RegCell {
  beta: number;
  se: number;
  stars: number;
}

export interface RegTable {
  cols: { title: string; y: string; method: string }[];
  /** Константа стоит последней. digits: сколько знаков после запятой нужно всей строке */
  rows: { label: string; digits: number; cells: (RegCell | null)[] }[];
  stats: { label: string; values: string[] }[];
  notes: string[];
}

export const starsOf = (p: number) => (p < 0.01 ? 3 : p < 0.05 ? 2 : p < 0.1 ? 1 : 0);
export const STARS = 'В скобках стандартные ошибки. * p < 0,1; ** p < 0,05; *** p < 0,01.';

/** «5 %: −2,86; 10 %: −2,57» для проверок, у которых p-value точно не считается */
export const critText = (t: TestResult) => (t.crit ?? []).map((c) => `${fmt(c.level * (c.level < 1 ? 100 : 1), 1)}${NBSP}%: ${fmt(c.value, 2, true)}`).join('; ');

const isConst = (c: Coef) => c.label === 'Константа';
/** Если знаков нужно больше, число пишут со степенью десяти: 2,73·10⁻¹⁴ */
export const DIGITS_MAX = 8;
/** Не меньше двух значащих знаков у ошибки, иначе малый эффект выглядит нулём */
const digitsFor = (se: number) => (!(se > 0) || !Number.isFinite(se) ? 3 : se >= 100 ? 0 : se >= 10 ? 1 : se >= 1 ? 2 : Math.max(3, Math.ceil(-Math.log10(se)) + 1));

export function regTable(cols: FitColumn[]): RegTable {
  const all = cols.flatMap((c) => c.coefs);
  const names = [...new Set([...all.filter((c) => !isConst(c)), ...all.filter(isConst)].map((c) => c.name))];
  return {
    cols: cols.map(({ title, y, method }) => ({ title, y, method })),
    rows: names.map((name) => {
      const own = cols.map((c) => c.coefs.find((k) => k.name === name));
      return {
        label: own.find(Boolean)!.label,
        digits: Math.max(...own.flatMap((k) => (k ? [digitsFor(k.se)] : []))),
        cells: own.map((k) => (k ? { beta: k.beta, se: k.se, stars: starsOf(k.p) } : null)),
      };
    }),
    stats: [...new Set(cols.flatMap((c) => c.stats.map((s) => s.label)))].map((label) => ({ label, values: cols.map((c) => c.stats.find((s) => s.label === label)?.value ?? '') })),
    notes: [
      STARS,
      ...cols.flatMap((c) => (c.dropped.length ? [`Столбец ${c.title}: не вошли ${c.dropped.join(', ')}, потому что полностью выражаются через остальные переменные или эффекты.`] : [])),
      ...cols.flatMap((c) => (c.converged ? [] : [`Столбец ${c.title}: расчёт не сошёлся, на эти числа опираться нельзя.`])),
    ],
  };
}
