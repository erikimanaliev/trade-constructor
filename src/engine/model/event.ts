import { and, fmt } from '../format';
import type { ModelResult, TestResult } from '../outcome';
import type { ModelSpec } from '../recipe';
import type { Column, FitOut } from '../stats/api';
import { fit } from '../stats/fit';
import { quantile } from '../stats/quantile';
import { jointZero } from '../stats/regression';
import { groupIds } from './design';
import { covOf, type Fitted } from './estimate';
import type { Frame } from './frame';
import { pText } from './say';
import { low, sameTerm, termLabel } from './terms';
import { variable } from './vars';

export interface EventStudy {
  path: NonNullable<ModelResult['paths']>[number];
  test?: TestResult;
  /** Годы, к году base привязаны все отклонения */
  years: number[];
  base: number;
  out: FitOut;
  /** Есть с кем сравнивать: незатронутые в выборке и эффекты года в модели */
  against: boolean;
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

  // строки берём из столбца с событием: выборка должна совпадать
  const d = m.d;
  const treated = Uint8Array.from(d.rows, (r) => f.treated![r]);
  const time = Int32Array.from(d.rows, (r) => f.time[r]);
  // Год без данных о затронутых не рисуем, а сравниваем с последним годом до события, за который данные есть
  const seen = new Set(Array.from(m.out.used).filter((q) => treated[q]).map((q) => time[q]));
  const years = Array.from({ length: last - first + 1 }, (_, k) => first + k).filter((y) => seen.has(y));
  const base = Math.max(...years.filter((y) => y < spec.event!.year));
  if (!Number.isFinite(base) || !years.some((y) => y >= spec.event!.year) || years.length < 3) return null;
  const x: Column[] = d.x.filter((c) => !sameTerm(d.terms.get(c.name)!, event)).map((c) => ({ ...c }));
  const own = m.fe.includes('ij') || m.fe.includes('c');
  if (!own) x.push({ name: 'treated', v: Float64Array.from(treated) });
  for (const y of years) if (y !== base) x.push({ name: `y${y}`, v: Float64Array.from(treated, (v, r) => (v && time[r] === y ? 1 : 0)) });
  const input = { y: d.y, x, fe: m.fe.map((k) => ({ name: k, id: groupIds(f, d, k) })), cov: covOf(f, d, m.col) };
  let out: FitOut;
  try {
    out = m.quant ? quantile({ ...input, tau: m.quant.tau }) : fit({ ...input, method: m.col.method as 'ols' | 'ppml' | 'iv', ...(m.out.hat ? { endog: [...m.out.hat.keys()], z: d.z } : {}) });
  } catch {
    return null; // на переменную для каждого года данных не хватает, а сама модель при этом считается
  }

  // Изменение логарифма это темп: exp(b) − 1 дало бы отношение темпов, а не сдвиг уровня, поэтому остаются логарифмические пункты
  const pace = !!m.col.y.d;
  const relative = m.col.method === 'ppml' || (!!m.col.y.ln && !pace);
  const show = (b: number) => (relative ? (Math.exp(b) - 1) * 100 : pace && m.col.y.ln ? b * 100 : b);
  const at = (y: number) => out.names.indexOf(`y${y}`);
  const known = years.filter((y) => y === base || (at(y) >= 0 && Number.isFinite(out.se[at(y)])));
  const Y = low(names[m.col.y.v] ?? variable(f.kind, m.col.y.v).label);
  // С остальными сравнивают только эффекты года, и только если незатронутые в выборке есть
  const others = Array.from(m.out.used).some((q) => !treated[q]);
  const against = others && m.fe.some((k) => k === 't' || k === 'it' || k === 'jt');
  // Если событие стоит ещё и в произведении, отклонения по годам относятся к нулю второй переменной
  const at0 = m.col.x.flatMap((t) => (t.by && t.v === 'event' ? [t.by] : t.by?.v === 'event' ? [{ ...t, by: undefined }] : [])).map((t) => `«${low(termLabel(f.kind, t, names))}» = 0`);
  const only = at0.length ? `, при ${and(at0)}` : '';
  const unit = relative ? ', %' : pace && m.col.y.ln ? ', лог. п.' : '';
  // С эффектами года это разность разностей: у выбранных показатель мог и упасть, если у остальных он упал сильнее
  const path = {
    title: `${spec.event.label}: ${
      pace
        ? against
          ? `на сколько изменение за год показателя «${Y}» у выбранных отличается от остальных по сравнению с ${base} годом`
          : `на сколько изменение за год показателя «${Y}» отличается от ${base} года`
        : against
          ? `на сколько сдвиг показателя «${Y}» с ${base} года у выбранных отличается от сдвига у остальных`
          : `насколько ${Y} отличается от уровня ${base} года`
    }${only}${unit}`,
    x: known.map(String),
    at: known,
    markAt: spec.event.year,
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
    h0: against ? 'До события выбранные и остальные менялись одинаково' : `До события показатель у выбранных был таким же, как в ${base} году`,
    stat: Number.isFinite(w.df2) ? w.stat : w.stat * w.df1,
    statName: Number.isFinite(w.df2) ? `F(${w.df1}, ${fmt(w.df2, 0)})` : `χ²(${w.df1})`,
    p: w.p,
    ok: w.p >= 0.05,
    say:
      !against
        ? `${w.p >= 0.05 ? `Заметных отличий от ${base} года до события нет (${pText(w.p)})` : `Показатель менялся ещё до события (${pText(w.p)})`}. ${others ? 'Эффектов года в модели нет, поэтому с остальными это не сравнение' : 'Незатронутых в выборке нет, поэтому это не проверка параллельных трендов'}: общие для всех изменения от события не отделены.`
        : w.p >= 0.05
        ? `Заметных расхождений до события нет (${pText(w.p)}), сравнение выглядит честным. Но это не доказывает, что и дальше всё шло бы одинаково.`
        : `Расхождения были ещё до события (${pText(w.p)}): часть эффекта может быть продолжением старой тенденции, а не следствием события.`,
  };
  return { path, test, years: known, base, out, against };
}

