/** Функции распределений для p-value и доверительных интервалов. Сверены со scipy в tests/stats.test.ts. */

const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

function lnGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  x -= 1;
  let a = 0.99999999999980993;
  const t = x + 7.5;
  LANCZOS.forEach((c, i) => (a += c / (x + i + 1)));
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Непрерывная дробь для неполной бета-функции (метод Ленца). */
function betaFraction(x: number, a: number, b: number): number {
  const tiny = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let h = d;
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m;
    let k = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + k * d;
    c = 1 + k / c;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    c = Math.abs(c) < tiny ? tiny : c;
    h *= d * c;
    k = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + k * d;
    c = 1 + k / c;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    c = Math.abs(c) < tiny ? tiny : c;
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-15) break;
  }
  return h;
}

/** Регуляризованная неполная бета-функция I_x(a, b). */
function betaInc(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (front * betaFraction(x, a, b)) / a : 1 - (front * betaFraction(1 - x, b, a)) / b;
}

/** Верхняя неполная гамма-функция Q(1/2, x): через неё выражается хвост нормального распределения. */
function gammaQHalf(x: number): number {
  const front = Math.exp(-x + 0.5 * Math.log(x) - lnGamma(0.5));
  if (x < 1.5) {
    let sum = 2;
    let term = 2;
    for (let n = 1; n < 500; n++) {
      term *= x / (0.5 + n);
      sum += term;
      if (term < sum * 1e-17) break;
    }
    return 1 - front * sum;
  }
  const tiny = 1e-300;
  let b = x + 0.5;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - 0.5);
    b += 2;
    d = an * d + b;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    c = b + an / c;
    c = Math.abs(c) < tiny ? tiny : c;
    const step = d * c;
    h *= step;
    if (Math.abs(step - 1) < 1e-16) break;
  }
  return front * h;
}

export function normalCdf(z: number): number {
  if (z === 0) return 0.5;
  const tail = 0.5 * gammaQHalf((z * z) / 2);
  return z > 0 ? 1 - tail : tail;
}

export function normalTwoSided(z: number): number {
  return z === 0 ? 1 : gammaQHalf((z * z) / 2);
}

export function tTwoSided(t: number, df: number): number {
  return betaInc(df / (df + t * t), df / 2, 0.5);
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
