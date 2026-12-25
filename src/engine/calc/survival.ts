/** Непрерывный отрезок лет, когда товар шёл в страну. */
export interface Spell {
  /** Номер первого года в ряду */
  from: number;
  years: number;
  /** false: конец не виден, потому что данные кончились или пара перестала отчитываться */
  ended: boolean;
}

/**
 * Отрезки поставок в ряду лет: положительное число это торговля, ноль её отсутствие, NaN неизвестно.
 * Отрезок, который уже шёл в первом году или начался сразу после неизвестного года, не берём: его начало не видно.
 */
export function spells(y: ArrayLike<number>): Spell[] {
  const out: Spell[] = [];
  for (let t = 1; t < y.length; t++) {
    if (!(y[t] > 0) || y[t - 1] !== 0) continue;
    let end = t + 1;
    while (end < y.length && y[end] > 0) end++;
    out.push({ from: t, years: end - t, ended: end < y.length && y[end] === 0 });
    t = end - 1;
  }
  return out;
}

export interface LifeTable {
  /** Сколько отрезков дожило до начала года n (n = 1, 2, …) */
  risk: Float64Array;
  /** Сколько прервалось после n лет */
  ended: Float64Array;
  /** Доля поставок, которые живут дольше n лет */
  alive: Float64Array;
  /** Стандартная ошибка по Гринвуду */
  se: Float64Array;
}

/** Оценка Каплана и Мейера (1958): S(n) = Π (1 − d / r). Незаконченные отрезки участвуют, пока за ними можно следить. */
export function kaplanMeier(list: { years: number; ended: boolean }[]): LifeTable {
  // Год, после которого не проследили ни за кем, ответа не даёт: иначе вышло бы, что его переживают все
  const max = list.reduce((m, s) => Math.max(m, s.ended ? s.years : s.years - 1), 0);
  const risk = new Float64Array(max);
  const ended = new Float64Array(max);
  for (const s of list) {
    for (let n = 0; n < Math.min(s.years, max); n++) risk[n]++;
    if (s.ended) ended[s.years - 1]++;
  }
  const alive = new Float64Array(max);
  const se = new Float64Array(max);
  let s = 1;
  let v = 0;
  for (let n = 0; n < max; n++) {
    s *= 1 - ended[n] / risk[n];
    v += risk[n] > ended[n] ? ended[n] / (risk[n] * (risk[n] - ended[n])) : 0;
    alive[n] = s;
    se[n] = s * Math.sqrt(v);
  }
  return { risk, ended, alive, se };
}
