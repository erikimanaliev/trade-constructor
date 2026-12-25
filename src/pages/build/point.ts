import type { Outcome, TableResult } from '@/engine/outcome';
import type { ChartKind, Recipe } from '@/engine/recipe';
import type { Point } from '@/ui/charts/common';
import { choose, kindOf } from '@/ui/view';

/** Точка, на которой раскрыт расчёт, пока человек не выбрал свою: первая строка, последний период. */
function firstPoint(out: Outcome, recipe: Recipe, wish?: ChartKind): Point | null {
  const t = out.table;
  if (!t?.rows.length) return null;
  const c = choose(t, recipe.view, kindOf(out, recipe.view, wish));
  const w = t.axis.labels.length;
  for (const i of c.rows) for (let k = w - 1; k >= 0; k--) if (Number.isFinite(t.y[i * w + k])) return { row: t.rows[i].id, period: t.axis.labels[k] };
  return null;
}

const has = (t: TableResult | undefined, p: Point | null) => !!p && !!t && t.axis.labels.includes(p.period) && t.rows.some((r) => r.id === p.row);

/** Точка, на которой раскрыт расчёт. У столбцов период всегда тот, за который они стоят: иначе под графиком другой год. */
export function pointOf(out: Outcome, recipe: Recipe, at: Point | null, wish?: ChartKind): Point | null {
  const t = out.table;
  const own = has(t, at) ? at : null;
  const kind = kindOf(out, recipe.view, wish);
  if (kind !== 'bar' || !t?.rows.length) return own ?? firstPoint(out, recipe, wish);
  const c = choose(t, recipe.view, kind);
  const full = (i: number) => Number.isFinite(t.y[i * t.axis.labels.length + c.at]);
  const mine = t.rows.findIndex((r) => r.id === own?.row);
  const row = mine >= 0 && full(mine) ? mine : (c.rows.find(full) ?? c.rows[0]);
  return row === undefined ? null : { row: t.rows[row].id, period: t.axis.labels[c.at] };
}
