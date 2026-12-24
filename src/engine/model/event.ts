import { fmt } from '../format';
import type { ModelResult, TestResult } from '../outcome';
import type { ModelSpec } from '../recipe';
import type { Column, FitOut } from '../stats/api';
import { fit } from '../stats/fit';
import { jointZero } from '../stats/regression';
import { groupIds } from './design';
import { covOf, type Fitted } from './estimate';
import type { Frame } from './frame';
import { pText } from './say';
import { low, sameTerm } from './terms';
import { variable } from './vars';

export interface EventStudy {
  path: NonNullable<ModelResult['paths']>[number];
  test?: TestResult;
  /** Годы, к году base привязаны все отклонения */
  years: number[];
  base: number;
  out: FitOut;
}

/**
 * Событие по годам: вместо одной переменной «после события» для каждого года своя.
 * Все отклонения считаются от последнего года до события. Модель та же, что в столбце с событием.
 */
export function eventStudy(f: Frame, spec: ModelSpec, m: Fitted, names: Record<string, string>): EventStudy | null {
  if (!spec.event || !f.treated || f.kind === 'series') return null;
  const event = { v: 'event' };
  if (!m.col.x.some((t) => sameTerm(t, event))) return null;
  const [first, last] = f.span;
  const base = spec.event.year - 1;
  if (base < first || spec.event.year > last || last - first < 2) return null;

  // строки берём из столбца с событием: выборка должна совпадать
  const d = m.d;
  const treated = Uint8Array.from(d.rows, (r) => f.treated![r]);
  const time = Int32Array.from(d.rows, (r) => f.time[r]);
  const years = Array.from({ length: last - first + 1 }, (_, k) => first + k);
  const x: Column[] = d.x.filter((c) => !sameTerm(d.terms.get(c.name)!, event)).map((c) => ({ ...c }));
  const own = m.fe.includes('ij') || m.fe.includes('c');
  if (!own) x.push({ name: 'treated', v: Float64Array.from(treated) });
  for (const y of years) if (y !== base) x.push({ name: `y${y}`, v: Float64Array.from(treated, (v, r) => (v && time[r] === y ? 1 : 0)) });
  const out = fit({
    y: d.y,
    x,
    method: m.col.method as 'ols' | 'ppml' | 'iv',
    ...(m.out.hat ? { endog: [...m.out.hat.keys()], z: d.z } : {}),
    fe: m.fe.map((k) => ({ name: k, id: groupIds(f, d, k) })),
    cov: covOf(f, d, m.col),
  });

  const relative = m.col.method === 'ppml' || !!m.col.y.ln;
  const show = (b: number) => (relative ? (Math.exp(b) - 1) * 100 : b);
  const at = (y: number) => out.names.indexOf(`y${y}`);
  const known = years.filter((y) => y === base || at(y) >= 0);
  const Y = low(names[m.col.y.v] ?? variable(f.kind, m.col.y.v).label);
  const path = {
    title: `${spec.event.label}: насколько ${Y} ${relative ? `отличается от уровня ${base} года, %` : `отличается от уровня ${base} года`}`,
    x: known.map(String),
    y: known.map((y) => (y === base ? 0 : show(out.beta[at(y)]))),
    lo: known.map((y) => (y === base ? 0 : show(out.ci[at(y)][0]))),
    hi: known.map((y) => (y === base ? 0 : show(out.ci[at(y)][1]))),
    mark: String(spec.event.year),
  };
  const before = known.filter((y) => y < base).map(at);
  const w = before.length ? jointZero(out.beta, out.vcov, before, out.df) : undefined;
  const test: TestResult | undefined = w && {
    id: 'pretrend',
    name: 'Отклонения до события',
    h0: 'До события выбранные и остальные менялись одинаково',
    stat: Number.isFinite(w.df2) ? w.stat : w.stat * w.df1,
    statName: Number.isFinite(w.df2) ? `F(${w.df1}, ${fmt(w.df2, 0)})` : `χ²(${w.df1})`,
    p: w.p,
    ok: w.p >= 0.05,
    say:
      w.p >= 0.05
        ? `Заметных расхождений до события нет (${pText(w.p)}), сравнение выглядит честным. Но это не доказывает, что и дальше всё шло бы одинаково.`
        : `Расхождения были ещё до события (${pText(w.p)}): часть эффекта может быть продолжением старой тенденции, а не следствием события.`,
  };
  return { path, test, years: known, base, out };
}

