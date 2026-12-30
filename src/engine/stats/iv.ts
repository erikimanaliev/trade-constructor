import type { Cov, FitInput, FitOut } from './api';
import { chiTail, fTail } from './dist';
import { demeaned, report, residual, sample, scales, spread, squares, within, type Sample } from './fit';
import { absorbed, apply, covariance, cross, invert, jointZero, pick, quad, spreadOf, times, type Matrix, type Vec } from './regression';

/** Предсказание y по столбцам Z, для которых уже есть (Z'Z)^-1 */
function project(y: Vec, Z: Vec[], inv: Matrix): Vec {
  const e = residual(y, Z, apply(inv, cross(Z, [y]).map((r) => r[0])));
  return y.map((v, r) => v - e[r]);
}

/**
 * Двухшаговый МНК. Эффекты вычитаются из всех столбцов заранее. Ошибки берутся по остаткам с настоящей
 * переменной, а не с предсказанной, поэтому второй шаг нельзя заменить обычным МНК.
 */
export function iv(input: FitInput, s: Sample = sample(input)): FitOut {
  if (input.cov.kind === 'hc3') throw new Error('Для инструментов ошибки HC3 не считаются: возьмите HC1 или группы');
  const endog = new Set(input.endog ?? []);
  const inside = (name: string) => endog.has(name);
  if (!s.X.some((c) => inside(c.name))) throw new Error('Не выбрана переменная, которую заменяют инструменты');
  if (!s.Z.length) throw new Error('Не выбран ни один инструмент');

  // Инструменты: все внешние переменные модели и сами инструменты
  const own = s.X.filter((c) => !inside(c.name));
  const all = [...own, ...s.Z];
  const { X: Z, keep: kept, inv: ZZ } = within(all, s.fe);
  const outer = kept.flatMap((q, a) => (q >= own.length ? [a] : []));
  const X = s.X.map((c) => demeaned(c.v, s.fe));
  const y = demeaned(s.y, s.fe);
  const hats = s.X.map((c, a) => (inside(c.name) ? project(X[a], Z, ZZ) : X[a]));
  const need = s.X.filter((c) => inside(c.name)).length;
  if (outer.length < need) throw new Error(outer.length ? 'Инструментов меньше, чем переменных, которые они заменяют' : 'Инструменты полностью выражаются через другие переменные или эффекты');

  const { keep, inv } = invert(cross(hats, hats), scales(s.X, s.fe));
  // Если сами переменные различимы, а их предсказания нет, коэффициентов из этих инструментов не получить
  if (keep.length < invert(cross(X, X), scales(s.X, s.fe)).keep.length) throw new Error('Инструменты не различают переменные модели: коэффициенты по ним оценить нельзя. Возьмите другие инструменты или больше стран и лет');
  const names = keep.map((a) => s.X[a].name);
  const Xk = keep.map((a) => X[a]);
  const Hk = keep.map((a) => hats[a]);
  const beta = apply(inv, cross(Hk, [y]).map((r) => r[0]));
  const e = residual(y, Xk, beta);
  const ssr = squares(e);
  const out = report(input, s, {
    names,
    beta,
    X: Hk,
    u: e,
    bread: inv,
    fitted: s.y.map((v, r) => v - e[r]),
    resid: e,
    ll: NaN,
    r2: 1 - ssr / (s.level ? spread(s.y) : squares(s.y)),
    r2within: s.fe.length ? 1 - ssr / squares(y) : NaN,
    converged: true,
    iterations: 1,
  });

  const errors = (columns: Vec[], u: Vec, bread: Matrix) => covariance({ X: columns, u, bread, fe: s.fe, rows: s.used }, input.cov, false);
  const inner = keep.filter((a) => inside(s.X[a].name));
  const first = inner.map((a) => {
    // Несколько заменяемых переменных: из этой сначала убирается то, что объясняют остальные
    const others = keep.filter((b) => b !== a);
    let own = X[a];
    if (inner.length > 1) {
      const H = others.map((b) => hats[b]);
      own = residual(own, others.map((b) => X[b]), apply(invert(cross(H, H)).inv, cross(H, [own]).map((r) => r[0])));
    }
    const g = apply(ZZ, cross(Z, [own]).map((r) => r[0]));
    const c = errors(Z, residual(own, Z, g), ZZ);
    const w = jointZero(g, c.vcov, outer, c.df);
    if (inner.length > 1) {
      const q = outer.length - inner.length + 1;
      const f = w ? (w.stat * outer.length) / q : NaN;
      return { name: s.X[a].name, f, p: w ? fTail(f, q, c.df) : NaN };
    }
    const eff = input.cov.kind === 'classic' ? undefined : effective(pick(ZZ, outer), pick(c.vcov, outer), outer.map((q) => g[q]));
    return { name: s.X[a].name, f: w?.stat ?? NaN, p: w?.p ?? NaN, ...(eff === undefined ? {} : { eff }) };
  });
  const extra = outer.length - inner.length;
  return {
    ...out,
    first,
    tools: outer.length,
    kept: outer.map((a) => all[kept[a]].name),
    hat: new Map(inner.map((a) => [s.X[a].name, hats[a]])),
    ...(extra > 0 ? { overid: overid(y, Xk, Z, ZZ, e, input.cov, s, extra) } : {}),
    endogeneity: exogenous(y, Xk, inner.map((a) => X[a].map((v, r) => v - hats[a][r])), errors, s),
  };
}

/** Эффективная F: π'Aπ / след(V·A), где A = (Z'Z) инструментов после вычитания остальных переменных */
function effective(inv: Matrix, V: Matrix, g: number[]): number {
  const A = invert(inv).inv;
  return quad(A, g) / times(V, A).reduce((s, row, a) => s + row[a], 0);
}

/**
 * Согласованы ли лишние инструменты между собой. При обычных ошибках это тест Саргана, n·R² остатков
 * на инструменты; при устойчивых тест Хансена, минимум двухшагового обобщённого метода моментов.
 */
function overid(y: Vec, X: Vec[], Z: Vec[], ZZ: Matrix, e: Vec, cov: Cov, s: Sample, df: number): FitOut['overid'] {
  const n = y.length;
  if (cov.kind === 'classic' || cov.kind === 'hc3') {
    const stat = (n * quad(ZZ, cross(Z, [e]).map((r) => r[0]))) / squares(e);
    return { stat, df, p: chiTail(stat, df) };
  }
  const S = invert(spreadOf(Z.map((z) => z.map((v, r) => v * e[r])), cov, s.used), undefined, 1e-12);
  // Групп меньше, чем инструментов: веса моментов не определены
  if (S.keep.length < Z.length) return undefined;
  const ZX = cross(Z, X);
  const Zy = cross(Z, [y]).map((r) => r[0]);
  const W = S.inv;
  const left = X.map((_, a) => apply(W, ZX.map((row) => row[a])));
  const A = left.map((l) => X.map((_, b) => ZX.reduce((t, row, q) => t + l[q] * row[b], 0)));
  const { keep, inv } = invert(A, undefined, 1e-14);
  if (keep.length < X.length) return undefined;
  const b = apply(inv, left.map((l) => l.reduce((t, v, q) => t + v * Zy[q], 0)));
  const g = Zy.map((v, q) => v - ZX[q].reduce((t, x, a) => t + x * b[a], 0));
  const stat = quad(W, g);
  return { stat, df, p: chiTail(stat, df) };
}

/** Тест Дарбина, Ву и Хаусмана: остатки первого шага добавляются в обычный МНК. Значимы, значит МНК смещён. */
function exogenous(y: Vec, X: Vec[], v: Vec[], errors: (X: Vec[], u: Vec, bread: Matrix) => { vcov: Matrix; df: number }, s: Sample): FitOut['endogeneity'] {
  const all = [...X, ...v];
  const { keep, inv } = invert(cross(all, all));
  const at = keep.flatMap((q, a) => (q >= X.length ? [a] : []));
  if (at.length < v.length || y.length <= keep.length + absorbed(s.fe)) return undefined;
  const cols = keep.map((q) => all[q]);
  const beta = apply(inv, cross(cols, [y]).map((r) => r[0]));
  const c = errors(cols, residual(y, cols, beta), inv);
  const w = jointZero(beta, c.vcov, at, c.df);
  return w && { stat: w.stat, p: fTail(w.stat, w.df1, w.df2) };
}

