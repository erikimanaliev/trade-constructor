/** Сравнение чисел для законов и для проверки самой проверки: замечаем только то, что заметит второй расчёт. */

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Число в границах: пустая строка, вне их: что не так. null: числа нет, проверять нечего. Сломанная граница или бесконечность это отказ, а не пройденный закон */
export function outside(x: number, lo: number, hi: number): string | null {
  if (Number.isNaN(x ?? NaN)) return null;
  if (Number.isNaN(lo ?? NaN) || Number.isNaN(hi ?? NaN) || lo > hi) return 'граница не посчиталась';
  if (!Number.isFinite(x)) return 'бесконечность';
  const room = 1e-6 * Math.max(1, Math.abs(lo), Number.isFinite(hi) ? Math.abs(hi) : 0);
  return x < lo - room || x > hi + room ? 'вне границ' : '';
}

/** Число, которое второй расчёт сверяет до 1e-4: rel относительно самого числа, abs по разности (вероятности) */
const rel = (v: any): any => (typeof v === 'number' ? { rel: v } : (v?.map?.(rel) ?? null));
const abs = (v: any): any => (typeof v === 'number' ? { abs: v } : (v?.map?.(abs) ?? null));

/**
 * Только те числа модели, которые пересчитывают models.R и models-tests.R. Константу с её ошибкой и вероятностью они не сверяют,
 * у случайных эффектов не сверяют вероятности, при классических ошибках не считают J и эффективный F.
 */
export function checked(s: any): any {
  const slopes = (v: any) => v && s.names.flatMap((n: string, k: number) => (n === 'const' ? [] : [v[k]]));
  const plain = s.col.se === 'classic';
  const cluster = s.col.se === 'cluster';
  return {
    names: s.names,
    n: s.n,
    beta: slopes(s.beta),
    se: rel(slopes(s.se)),
    p: s.col.method === 're' ? null : abs(slopes(s.p)),
    first: rel(s.first?.map((x: any) => x.f)),
    eff: plain || s.first?.length !== 1 ? null : rel(s.first[0].eff),
    overid: plain ? null : rel(s.overid?.stat),
    dwh: rel(s.dwh?.stat),
    ev: s.ev && { years: s.ev.years, beta: rel(s.ev.beta), se: cluster ? rel(s.ev.se) : null, p: cluster ? abs(s.ev.test?.p) : null },
    hausman: rel(s.hausman?.map((x: any) => x.stat)),
    gaps: s.gaps,
  };
}

/** Отличие крупнее того, что второй расчёт прощает из-за округления. Возвращает место, где оно нашлось */
export function differs(a: any, b: any, scale = 0): string {
  const say = (x: number, y: number, room: number) => (Math.abs(x - y) > room ? ` ${x} вместо ${y}` : '');
  if (typeof a === 'number' && typeof b === 'number') return say(a, b, Math.max(2e-6 * Math.abs(b), 2e-6 * Math.min(1, scale), scale * 1e-7, 1e-12));
  if (typeof a?.rel === 'number' && typeof b?.rel === 'number') return say(a.rel, b.rel, 1e-4 * Math.abs(b.rel));
  if (typeof a?.abs === 'number' && typeof b?.abs === 'number') return say(a.abs, b.abs, 1e-4);
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const top = Array.isArray(b) && typeof b[0] === 'number' ? b.reduce((s: number, x: any) => Math.max(s, Math.abs(x ?? 0)), 0) : 0;
    for (const k of keys) {
      const where = differs(a[k], b[k], top);
      if (where) return `/${k}${where}`;
    }
    return '';
  }
  return (a ?? null) !== (b ?? null) ? ` ${JSON.stringify(a)?.slice(0, 60)} вместо ${JSON.stringify(b)?.slice(0, 60)}` : '';
}
