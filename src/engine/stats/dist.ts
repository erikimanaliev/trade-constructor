/**
 * Хвосты распределений для p-value и доверительных интервалов.
 * Точность около 1e-12 относительно самого p-value, в том числе для p порядка 1e-300 (сверено со scipy и mpmath в tests/stats.test.ts).
 */

const HALF_LN_2PI = 0.91893853320467274178;
const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** Поправка к формуле Стирлинга: ln Г(x) = (x - 1/2) ln x - x + ln(2п)/2 + stirling(x) */
function stirling(x: number): number {
  if (x < 10) return lnGamma(x) - ((x - 0.5) * Math.log(x) - x + HALF_LN_2PI);
  const q = 1 / (x * x);
  return (1 / 12 - q * (1 / 360 - q * (1 / 1260 - q * (1 / 1680 - q * (1 / 1188 - (q * 691) / 360360))))) / x;
}

export function lnGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  if (x >= 10) return (x - 0.5) * Math.log(x) - x + HALF_LN_2PI + stirling(x);
  const s = x - 1;
  let a = 0.99999999999980993;
  LANCZOS.forEach((c, i) => (a += c / (s + i + 1)));
  const t = s + 7.5;
  return HALF_LN_2PI + (s + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Непрерывная дробь методом Ленца: next(i) возвращает очередные числитель и знаменатель. */
function fraction(first: number, next: (i: number) => [number, number]): number {
  const guard = (v: number) => (Math.abs(v) < 1e-300 ? 1e-300 : v);
  let h = guard(first);
  let c = h;
  let d = 0;
  for (let i = 1; i <= 20000; i++) {
    const [a, b] = next(i);
    d = 1 / guard(b + a * d);
    c = guard(b + a / c);
    h *= c * d;
    if (Math.abs(c * d - 1) < 1e-16) break;
  }
  return h;
}

/** Неполная бета-функция I_x(a, b) при x = 1/(1 + r): отношение r известно точнее, чем x, когда x близок к единице. */
function betaTail(r: number, a: number, b: number): number {
  if (r <= 0) return 1;
  if (r === Infinity) return 0;
  const x = 1 / (1 + r);
  const y = r / (1 + r);
  const lnBeta =
    a >= 10 || b >= 10
      ? -(a - 0.5) * Math.log1p(b / a) - (b - 0.5) * Math.log1p(a / b) - 0.5 * Math.log(a + b) + HALF_LN_2PI + stirling(a) + stirling(b) - stirling(a + b)
      : lnGamma(a) + lnGamma(b) - lnGamma(a + b);
  const front = Math.exp(b * Math.log(r) - (a + b) * Math.log1p(r) - lnBeta);
  const tail = (v: number, p: number, q: number) =>
    front /
    (p *
      fraction(1, (i) => {
        const m = i >> 1;
        return [i % 2 ? (-(p + m) * (p + q + m) * v) / ((p + 2 * m) * (p + 2 * m + 1)) : (m * (q - m) * v) / ((p + 2 * m - 1) * (p + 2 * m)), 1];
      }));
  return x < (a + 1) / (a + b + 2) ? tail(x, a, b) : 1 - tail(y, b, a);
}

/** Верхняя неполная гамма-функция Q(a, x). */
function gammaTail(a: number, x: number): number {
  if (x <= 0) return 1;
  if (x === Infinity) return 0;
  const m = (x - a) / a;
  const ln = a < 10 ? a * Math.log(x) - x - lnGamma(a) : -a * (m - Math.log1p(m)) + 0.5 * Math.log(a) - HALF_LN_2PI - stirling(a);
  if (x < a + 1) {
    let sum = 1 / a;
    let term = sum;
    for (let i = 1; i < 20000 && term > sum * 1e-17; i++) sum += term *= x / (a + i);
    return 1 - Math.exp(ln) * sum;
  }
  return Math.exp(ln) / fraction(x + 1 - a, (i) => [-i * (i - a), x + 2 * i + 1 - a]);
}

export function normalTwoSided(z: number): number {
  return gammaTail(0.5, (z * z) / 2);
}

export function normalCdf(z: number): number {
  const tail = normalTwoSided(z) / 2;
  return z > 0 ? 1 - tail : tail;
}

export function tTwoSided(t: number, df: number): number {
  return Number.isFinite(df) ? betaTail((t * t) / df, df / 2, 0.5) : normalTwoSided(t);
}

/** Вероятность, что хи-квадрат с df степенями свободы больше x. */
export function chiTail(x: number, df: number): number {
  return gammaTail(df / 2, x / 2);
}

/** Вероятность, что F(df1, df2) больше f; при df2 = Infinity это хи-квадрат/df1. */
export function fTail(f: number, df1: number, df2: number): number {
  return Number.isFinite(df2) ? betaTail((df1 * f) / df2, df2 / 2, df1 / 2) : chiTail(f * df1, df1);
}

/** Квантиль Стьюдента делением отрезка пополам: точности с запасом хватает для интервалов. */
export function tQuantile(p: number, df: number): number {
  const target = 2 * (1 - p);
  let lo = 0;
  let hi = 1e3;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (tTwoSided(mid, df) > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export const normalPdf = (z: number): number => Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);

/** Квантиль нормального распределения: делим отрезок пополам, потом два шага Ньютона. */
export function normalQuantile(p: number): number {
  if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
  if (p > 0.5) return -normalQuantile(1 - p);
  let lo = -40;
  let hi = 0;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (normalCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  let z = (lo + hi) / 2;
  for (let i = 0; i < 2; i++) z -= (normalCdf(z) - p) / normalPdf(z);
  return z;
}
