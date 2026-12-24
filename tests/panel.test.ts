import { describe, expect, test } from 'vitest';
import type { Cov } from '@/engine/stats/api';
import { hausman, panel, vif, type PanelInput } from '@/engine/stats/panel';
import { checkSpec } from '@/engine/model';
import { estimate, toColumn, vifOf } from '@/engine/model/estimate';
import type { Frame } from '@/engine/model/frame';
import { hausmanTests } from '@/engine/model/hausman';
import { modelNotes } from '@/engine/model/notes';
import type { ModelColumn, ModelSpec, Term } from '@/engine/recipe';
import ref from './fixtures/panel.json';

type Name = 'full' | 'part';
const near = (got: number, want: number, tol: number) => expect(Math.abs(got - want) / Math.max(Math.abs(want), 1e-300), `${got} вместо ${want}`).toBeLessThan(tol);
const col = (d: Name, x: string) => Float64Array.from((ref.data[d] as Record<string, number[]>)[x]);
const ids = (d: Name, x: string) => Int32Array.from((ref.data[d] as Record<string, number[]>)[x]);
const input = (d: Name, x: string[]): Omit<PanelInput, 'method' | 'cov'> => ({ y: col(d, 'y'), x: x.map((name) => ({ name, v: col(d, name) })), unit: ids(d, 'c'), time: ids(d, 't') });
const cov = (d: Name, kind: string): Cov => (kind === 'cluster' ? { kind, by: [ids(d, 'c')] } : { kind: 'classic' });

describe('панельные методы против linearmodels и statsmodels', () => {
  test.each(ref.cases.map((c) => [`${c.data} ${c.method} ${c.cov}${c.years ? ', годы' : ''}`, c] as const))('%s', (_, c) => {
    const d = c.data as Name;
    const r = panel({ ...input(d, c.x), method: c.method as PanelInput['method'], years: c.years, cov: cov(d, c.cov) });
    expect(r.names).toEqual(c.want.names);
    expect(r.n).toBe(c.want.n);
    c.want.beta.forEach((b, k) => near(r.beta[k], b, 1e-8));
    c.want.se.forEach((s, k) => near(r.se[k], s, 1e-8));
    if (c.su === undefined) return;
    near(r.re!.su, c.su, 1e-8);
    near(r.re!.se, c.se!, 1e-8);
    c.theta!.forEach((t, k) => near(r.re!.theta[k], t, 1e-8));
  });
});

describe('панельные методы против plm в R', () => {
  test('случайные эффекты на полной панели и оценка «между»', () => {
    const r = panel({ ...input('full', ['x1', 'x2', 'z']), method: 're', cov: { kind: 'classic' } });
    ref.plm.full.re.beta.forEach((b, k) => near(r.beta[k], b, 1e-8));
    ref.plm.full.re.se.forEach((s, k) => near(r.se[k], s, 1e-8));
    for (const d of ['full', 'part'] as const) {
      const b = panel({ ...input(d, ['x1', 'x2', 'z']), method: 'be', cov: { kind: 'classic' } });
      ref.plm[d].be.beta.forEach((v, k) => near(b.beta[k], v, 1e-8));
      ref.plm[d].be.se.forEach((v, k) => near(b.se[k], v, 1e-8));
    }
  });
  test('первые разности', () => {
    const r = panel({ ...input('full', ['x1', 'x2']), method: 'fd', cov: { kind: 'classic' } });
    ref.plm.full.fd.beta.forEach((b, k) => near(r.beta[k], b, 1e-8));
    ref.plm.full.fd.se.forEach((b, k) => near(r.se[k], b, 1e-8));
  });
  test('тест Хаусмана, обычный и устойчивый к связи ошибок внутри страны', () => {
    const h = hausman(input('full', ['x1', 'x2', 'z']));
    expect(h.names).toEqual(['x1', 'x2']);
    near(h.classic!.stat, ref.plm.full.hausman.stat, 1e-7);
    near(h.classic!.p, ref.plm.full.hausman.p, 1e-6);
    // plm берёт χ² без поправки на малую выборку, здесь F с поправкой G/(G−1)·(n−1)/(n−k)
    const chi = (r: typeof h.robust, k: number) => r!.stat * r!.df1 * (30 / 29) * (299 / (300 - k));
    near(chi(h.robust, 6), ref.plm.full.robustZ, 1e-7);
    near(chi(hausman(input('full', ['x1', 'x2'])).robust, 5), ref.plm.full.robust.stat, 1e-7);
  });
  // Числа посчитаны в R (lm и sandwich::vcovCL) на тех же данных. С этими средними коэффициенты точно равны фиксированным эффектам
  test.each([['part', 9.86740236655], ['full', 12.132588128757]] as const)('устойчивый тест с эффектами года, панель %s: средние переменных года учтены', (d, stat) => {
    const r = hausman({ ...input(d, ['x1', 'x2']), years: true }).robust!;
    expect([r.df1, r.df2]).toEqual([2, 29]);
    near(r.stat, stat, 1e-8);
  });
});

describe('VIF', () => {
  test.each(['full', 'part'] as const)('как в statsmodels: %s', (d) => vif(input(d, ['x1', 'x2', 'z']).x).forEach((v, k) => near(v.v, ref.vif[d][k], 1e-9)));
  test('с эффектами страны считается по тому, что меняется во времени', () => {
    const v = vif(input('full', ['x1', 'x2', 'z']).x, [ids('full', 'c')]);
    expect(v.map((x) => x.name)).toEqual(['x1', 'x2']);
  });
});

describe('крайние случаи', () => {
  test('постоянная переменная в первых разностях отбрасывается', () => {
    const r = panel({ ...input('part', ['x1', 'z']), method: 'fd', cov: { kind: 'classic' } });
    expect(r.names).toEqual(['x1']);
    expect(r.dropped).toEqual(['z']);
  });
  test('один год или одна страна: понятный отказ', () => {
    const one = { y: Float64Array.of(1, 2, 3), x: [{ name: 'x', v: Float64Array.of(1, 5, 2) }], cov: { kind: 'classic' } as Cov };
    expect(() => panel({ ...one, unit: Int32Array.of(1, 2, 3), time: Int32Array.of(1, 1, 1), method: 'fd' })).toThrow(/соседних лет/);
    expect(() => panel({ ...one, unit: Int32Array.of(1, 1, 1), time: Int32Array.of(1, 2, 3), method: 're' })).toThrow(/две страны/);
    expect(() => panel({ ...one, unit: Int32Array.of(1, 2, 3), time: Int32Array.of(1, 1, 1), method: 're' })).toThrow(/слишком мало/);
  });
});

describe('панельные методы в модели', () => {
  const [C, Y] = [12, 8];
  /** Страны с постоянным отличием, которое связано с x: случайным эффектам верить нельзя */
  const frame = (link: number): Frame => {
    let s = 7;
    const u = () => (s = (s * 48271) % 2147483647) / 2147483647 - 0.5;
    const raw: Record<string, Float64Array> = { x: new Float64Array(C * Y), 'NY.GDP.MKTP.CD': new Float64Array(C * Y), 'SP.POP.TOTL': new Float64Array(C * Y), 'NY.GDP.MKTP.KD': new Float64Array(C * Y) };
    const [time, unit] = [new Int32Array(C * Y), new Int32Array(C * Y)];
    for (let c = 0; c < C; c++) {
      const a = 4 * u();
      for (let t = 0; t < Y; t++) {
        const r = c * Y + t;
        [time[r], unit[r]] = [2012 + t, c];
        const g = 3 * u() + link * a;
        raw['NY.GDP.MKTP.CD'][r] = Math.exp(20 + g);
        raw['NY.GDP.MKTP.KD'][r] = Math.exp(20 + g + 0.01 * u());
        raw['SP.POP.TOTL'][r] = Math.exp(15 + u());
        raw.x[r] = Math.exp(10 + 0.5 * g + 2 * a + 0.3 * u());
      }
    }
    return { kind: 'panel', n: C * Y, time, unit, inside: new Uint8Array(C * Y).fill(1), raw: (v) => raw[v], ids: (k) => (k === 't' ? time : unit), label: (r) => `${unit[r]}, ${time[r]}`, period: (r) => String(time[r]), keys: [], lost: [], gaps: [], sources: [], records: 0, span: [2012, 2019] };
  };
  const L = (v: string): Term => ({ v, ln: true });
  const col = (o: Partial<ModelColumn>): ModelColumn => ({ y: L('x'), x: [L('NY.GDP.MKTP.CD'), L('SP.POP.TOTL')], method: 're', fe: [], se: 'cluster', ...o });
  const run = (f: Frame, o: Partial<ModelColumn>) => estimate(f, col(o), {}, '(1)');

  test('случайные эффекты, «между», разности и МНК дают разные числа', () => {
    const f = frame(0.8);
    const b = (['ols', 're', 'be', 'fd'] as const).map((method) => run(f, { method, se: 'classic' }).out).map((o) => o.beta[o.names.indexOf('ln_gdp')]);
    expect(new Set(b.map((x) => x.toFixed(6))).size).toBe(4);
    expect(b[3]).toBeCloseTo(0.5, 1);
  });
  test('первые разности близки к эффекту страны и читаются как изменения', () => {
    const f = frame(0.8);
    const m = run(f, { method: 'fd' });
    expect(m.out.n).toBe(C * (Y - 1));
    expect(toColumn(f, m, {}).coefs[0].say).toMatch(/за год растёт.*за год в среднем меняется/);
  });
  test('Хаусман замечает связь отличий стран с переменной и советует замену', () => {
    const { tests, notes } = hausmanTests(frame(0.8), run(frame(0.8), {}));
    expect(tests.map((t) => t.id)).toEqual(['hausman-robust', 'hausman']);
    expect(tests[0].p!).toBeLessThan(0.05);
    expect(notes[0].title).toMatch(/не подходят/);
  });
  test('без связи: «не доказано», а не «нет»', () => {
    const { tests, notes } = hausmanTests(frame(0), run(frame(0), {}));
    expect(tests[0].p!).toBeGreaterThan(0.05);
    expect(tests[0].say).toMatch(/не доказано/);
    expect(notes[0].text).toMatch(/не опроверг/);
  });
  test('VIF: почти одинаковые переменные названы, разные нет', () => {
    const f = frame(0);
    const spec = (x: Term[]): ModelSpec => ({ data: 'panel', sample: { years: [2012, 2019] }, cols: [col({ method: 'ols', x })] });
    const titles = (x: Term[]) => {
      const m = run(f, { method: 'ols', x });
      return modelNotes(f, spec(x), [m], { vif: vifOf(f, m) }).map((n) => n.title);
    };
    expect(titles([L('NY.GDP.MKTP.CD'), L('NY.GDP.MKTP.KD')])).toContain('Переменные повторяют друг друга');
    expect(titles([L('NY.GDP.MKTP.CD'), L('SP.POP.TOTL')])).not.toContain('Переменные повторяют друг друга');
    // Квадрат связан со своей переменной по построению
    expect(titles([L('NY.GDP.MKTP.CD'), { ...L('NY.GDP.MKTP.CD'), sq: true }, L('SP.POP.TOTL')])).not.toContain('Переменные повторяют друг друга');
  });
  test('эффект страны вместе со случайными эффектами и один год: понятный отказ', () => {
    const spec = (o: Partial<ModelColumn>, years: [number, number] = [2012, 2019]): ModelSpec => ({ data: 'panel', sample: { years }, cols: [col(o)] });
    expect(() => checkSpec(spec({ fe: ['c'] }))).toThrow(/не подходят/);
    expect(() => checkSpec(spec({ method: 'fd' }, [2020, 2020]))).toThrow(/несколько лет/);
    expect(() => checkSpec(spec({ fe: ['t'] }))).not.toThrow();
  });
});
