import { monthGen, NBSP } from '../format';
import type { Coef, FitColumn, Note } from '../outcome';
import { countryLabel } from '../refs';
import { fit } from '../stats/fit';
import { Absorber, groups } from '../stats/hdfe';
import { apply, cross, invert } from '../stats/regression';
import { groupIds } from './design';
import { covOf, type Fitted } from './estimate';
import type { Frame } from './frame';
import { pText, shiftText, sig } from './say';
import { low } from './terms';
import { oneMonth, variable } from './vars';

/**
 * Держится ли вывод на одном месяце, одной стране или одной паре. Сначала по приближённой формуле ищем
 * наблюдение, без которого коэффициент сдвинулся бы сильнее всего, потом честно считаем модель без него.
 */
export interface Hinge {
  name: string;
  label: string;
  /** «без марта 2022 года», «без Ирландии», «без пары Китай → Россия» */
  without: string;
  full: { beta: number; p: number };
  cut: { beta: number; p: number };
  /** Пропала или появилась значимость, сменился знак или коэффициент изменился больше чем на треть */
  breaks: boolean;
  /** Пересчитали без каждого по очереди, поэтому «самый влиятельный» здесь точно */
  sure: boolean;
}

const FIRST = ['event', 'tariff', 'dist', 'distw', 'eaeu', 'fta', 'cis', 'exussr'];

/** Коэффициенты, по которым делают вывод: событие, расстояние, союзы, а для остальных данных первые переменные. */
export function main(f: Frame, m: Fitted, c: FitColumn): Coef[] {
  const rank = (name: string) => {
    const t = m.d.terms.get(name);
    if (!t || t.by) return 99;
    const k = FIRST.indexOf(t.v);
    return f.kind === 'pairs' ? (k < 0 ? 50 : k) : t.v === 'event' ? 0 : 10;
  };
  return c.coefs
    .filter((x) => x.say && !x.say.startsWith('Читается вместе') && !oneMonth(m.d.terms.get(x.name)?.v ?? ''))
    .map((x, k) => ({ x, k }))
    .sort((a, b) => rank(a.x.name) - rank(b.x.name) || a.k - b.k)
    .slice(0, 2)
    .map(({ x }) => x);
}

export function hinge(f: Frame, m: Fitted, x: Coef): Hinge | null {
  const { d, out, col } = m;
  const event = d.terms.get(x.name)?.v === 'event';
  if (!['ols', 'ppml', 'iv'].includes(col.method) || (f.kind === 'pairs' && !(event && f.treated))) return null;
  const { used } = out;
  const n = used.length;
  const take = (v: ArrayLike<number>) => Float64Array.from(used, (r) => v[r]);
  const w = col.method === 'ppml' ? out.fitted : undefined;

  // очищаем переменную от всех остальных и от эффектов
  // у метода инструментов вместо самой переменной её предсказание с первого шага, уже без эффектов
  const values = (c: { name: string; v: ArrayLike<number> }) => out.hat?.get(c.name)?.slice() ?? take(c.v);
  const own = values(d.x.find((c) => c.name === x.name)!);
  const rest = d.x.filter((c) => c.name !== x.name && out.names.includes(c.name)).map(values);
  if (m.fe.length) {
    const a = new Absorber(m.fe.map((k) => groups(groupIds(f, d, k), used)), n).weigh(w);
    for (const v of [own, ...rest]) a.demean(v, cross([v], [v], w)[0][0], 1e-8);
  } else rest.unshift(new Float64Array(n).fill(1));
  const { keep, inv } = invert(cross(rest, rest, w));
  const X = keep.map((k) => rest[k]);
  apply(inv, cross(X, [own], w).map((r) => r[0])).forEach((b, k) => {
    for (let r = 0; r < n; r++) own[r] -= b * X[k][r];
  });

  // вклад каждого месяца, страны или пары в числитель и знаменатель коэффициента
  const row = (r: number) => d.rows[used[r]];
  const unit = (r: number) => (f.kind === 'series' ? row(r) : f.unit[row(r)]);
  const part = new Map<number, { a: number; s: number; h: number; row: number }>();
  let all = 0;
  // рычаг наблюдения по остальным переменным; нужен только ряду, где уходит ровно одно наблюдение
  const lever = (r: number) => (w ? w[r] : 1) * X.reduce((t, a, i) => t + a[r] * X.reduce((u, b, j) => u + inv[i][j] * b[r], 0), 0);
  for (let r = 0; r < n; r++) {
    const s = (w ? w[r] : 1) * own[r] * own[r];
    all += s;
    const g = part.get(unit(r)) ?? { a: 0, s: 0, h: f.kind === 'series' ? lever(r) : 0, row: row(r) };
    g.a += own[r] * out.resid[r];
    g.s += s;
    part.set(unit(r), g);
  }
  // без одного наблюдения коэффициент МНК сдвигается ровно на x·e / (1 − h) / Σx², где h полный рычаг; для группы это приближение
  const shift = (g: { a: number; s: number; h: number }) => {
    const left = 1 - g.h - g.s / all;
    return left > 1e-6 ? Math.abs(g.a / (left * all)) : 0;
  };
  if (part.size < 3) return null;
  // формула не знает, как сдвинутся эффекты, поэтому проверяем и того, у кого самый большой вес, а где пересчёт быстрый, трёх первых
  const list = [...part];
  // Эффект события могут держать и затронутые, и те, с кем их сравнивают: проверяем обе группы
  const hit = event && f.treated && f.kind !== 'series' ? list.filter(([, g]) => f.treated![g.row]) : list;
  const best = (size: (g: { a: number; s: number; h: number }) => number, k = 1, from = list) => [...from].sort((a, b) => size(b[1]) - size(a[1])).slice(0, k);
  const start = w && new Float64Array(d.y.length).fill(1);
  if (start) used.forEach((r, q) => (start[r] = w[q]));
  const series = f.kind === 'series';
  const full = { beta: x.beta, p: x.p };

  // считаем заново: в ряду месяц получает свою переменную, в остальных данных строки уходят
  // Мало стран: проще пересчитать без каждой, чем гадать по формуле
  const sure = f.kind === 'series' || (f.kind === 'panel' && n * list.length <= 60_000);
  const without = ([id, g]: (typeof list)[number]): Hinge | null => {
    const gone = Uint8Array.from(d.rows, (r) => ((series ? r : f.unit[r]) === id ? 1 : 0));
    let again;
    try {
      again = fit({
        y: series ? d.y : d.y.map((v, r) => (gone[r] ? NaN : v)),
        x: series ? [...d.x, { name: 'gone', v: Float64Array.from(gone) }] : d.x,
        method: col.method as 'ols' | 'ppml' | 'iv',
        ...(col.method === 'iv' ? { endog: [...out.hat!.keys()], z: d.z } : {}),
        fe: m.fe.map((k) => ({ name: k, id: groupIds(f, d, k) })),
        cov: covOf(f, d, col),
        ...(start ? { start } : {}),
      });
    } catch {
      return null; // без этой страны наблюдений на модель не хватает, сама модель от этого не хуже
    }
    const at = again.names.indexOf(x.name);
    if (at < 0 || !again.converged) return null;
    const cut = { beta: again.beta[at], p: again.p[at] };
    const seen = full.p < 0.1;
    return {
      name: x.name,
      label: x.label,
      without: series ? `без ${monthGen(f.period(g.row))}` : f.kind === 'panel' ? `без ${countryLabel(f.keys[0].at(g.row) as string, 'g')}` : `без пары ${f.label(g.row).replace(/, \d{4}$/, '')}`,
      full,
      cut,
      sure,
      breaks: seen !== cut.p < 0.1 || (seen && (full.beta * cut.beta < 0 || Math.abs(cut.beta - full.beta) > Math.abs(full.beta) / 3)),
    };
  };
  const moved = (h: Hinge) => Math.abs(h.cut.beta - h.full.beta);
  return (sure && !series ? list : [...new Set([...best(shift, f.kind === 'pairs' ? 1 : 3), ...best((g) => g.s, 1, hit), ...(hit.length < list.length ? best(shift, 1, hit) : [])])])
    .map(without)
    .filter((h) => h !== null)
    .reduce<Hinge | null>((a, b) => (!a || moved(b) > moved(a) ? b : a), null);
}

const ONE = { series: 'одном месяце', panel: 'одной стране', pairs: 'одной паре стран' };

/** Что меняется без самого влиятельного наблюдения, одним предложением. */
export function sayHinge(f: Frame, m: Fitted, h: Hinge): string {
  const t = m.d.terms.get(h.name)!;
  const start = h.without[0].toUpperCase() + h.without.slice(1);
  if (h.full.p < 0.1 && h.cut.p >= 0.1) return `Вывод держится на ${ONE[f.kind]}: ${h.without} связь не видна (${pText(h.cut.p)}).`;
  if (h.full.p >= 0.1) return `Вывод неустойчив: ${h.without} связь видна${h.cut.p >= 0.05 ? `, но только на уровне 10${NBSP}%` : ''} (коэффициент ${sig(h.cut.beta)}, ${pText(h.cut.p)}).`;
  const relative = m.col.method === 'ppml' || !!m.col.y.ln;
  if (relative && variable(f.kind, t.v).dummy) return `${start} оценка другая: ${low(variable(f.kind, m.col.y.v).label)} ${shiftText(h.cut.beta)}, а не ${shiftText(h.full.beta)}.`;
  return `${start} коэффициент ${sig(h.cut.beta)} вместо ${sig(h.full.beta)}.`;
}

export function hingeNote(f: Frame, list: { col: number; m: Fitted; h: Hinge }[], cols: number): Note | null {
  const bad = list.filter((x) => x.h.breaks).slice(0, 3);
  if (!bad.length) return null;
  const line = ({ col, h }: (typeof bad)[number]) =>
    `«${h.label}»${cols > 1 ? ` в столбце ${col + 1}` : ''}: ${sig(h.full.beta)} (${pText(h.full.p)}), ${h.without} ${sig(h.cut.beta)} (${pText(h.cut.p)})`;
  return {
    level: 'warn',
    title: `Вывод держится на ${ONE[f.kind]}`,
    text: `Посчитали ещё раз без ${bad.every((x) => x.h.sure) ? 'самого влиятельного наблюдения' : 'одного из самых влиятельных наблюдений'}, и коэффициент заметно изменился. ${bad.map(line).join('; ')}. Разберитесь, что там произошло, и приводите в работе обе оценки.`,
  };
}
