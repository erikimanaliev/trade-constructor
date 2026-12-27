import { describe, expect, test } from 'vitest';
import type { Store } from '@/engine/data/store';
import { runModel } from '@/engine/model';
import { estimate, toColumn } from '@/engine/model/estimate';
import type { Frame } from '@/engine/model/frame';
import { hinge, main } from '@/engine/model/robust';
import { sayCoef } from '@/engine/model/say';
import type { ModelColumn, ModelSpec } from '@/engine/recipe';
import { fit } from '@/engine/stats/fit';

/** Свой датчик случайных чисел: одинаковый ряд при каждом запуске */
const noise = (seed: number) => {
  let s = seed;
  const u = () => (s = (s * 48271) % 2147483647) / 2147483647;
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
};
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

// ---------- Месячные ряды ----------

const MONTHS = 96; // с января 2015 по декабрь 2022 года
const SHOCK = 5 * 12 + 2; // март 2020 года

/** Импорт и курс как уровни, у которых заданы месячные изменения логарифмов */
function months(link: number, shock: boolean, late = false, lag = 0): Store {
  const a = noise(7);
  const b = noise(11);
  const dx = Array.from({ length: MONTHS }, () => 0.02 * a());
  const dy = dx.map((_, t) => link * (dx[t - lag] ?? 0) + 0.02 * b());
  if (shock) [dx[SHOCK], dy[SHOCK]] = [0.4, -0.3];
  if (late) [dx[SHOCK], dy[SHOCK + 1]] = [0.4, -0.3];
  const level = (d: number[], from: number) => d.map(((s) => (v: number) => Math.exp((s += v)))(Math.log(from)));
  const m = level(dy, 20_000);
  const file: Record<string, unknown> = {
    'cbr/trade.json': { from: '2015-01', x: m.map((v) => v * 1.5), m },
    'cbr/fx.json': { from: '2015-01', cur: { USD: { m: level(dx, 60) } } },
  };
  return { json: async <T,>(p: string) => file[p] as T, parquet: async () => ({}), has: async (p) => p in file };
}
const D = (v: string) => ({ v, ln: true, d: true });
const spec = (extra: ModelColumn['x'] = [], se: ModelColumn['se'] = 'classic'): ModelSpec => ({
  data: 'series',
  sample: { years: [2015, 2022] },
  cols: [{ y: D('cbr.m'), x: [D('fx.USD'), ...extra], method: 'ols', fe: [], se }],
});

describe('держится ли вывод на одном месяце', () => {
  test('один шок создаёт связь: об этом сказано и в выводе, и в предупреждении', async () => {
    const o = await runModel(months(0, true), spec([], 'hac'));
    const fx = o.model!.cols[0].coefs.find((c) => c.name === 'd_ln_fx_usd')!;
    expect(fx.p).toBeLessThan(0.001);
    expect(o.say.map(plain).join(' ')).toMatch(/Вывод держится на одном месяце: без марта 2020 года связь не видна \(p = 0,\d+\)/);
    expect(o.notes[0].title).toBe('Вывод держится на одном месяце');
  });
  test('связь есть во всех месяцах: предупреждения нет', async () => {
    const o = await runModel(months(-0.8, false), spec([], 'hac'));
    expect(o.say.map(plain).join(' ')).not.toMatch(/держится|неустойчив/);
    expect(o.notes.map((n) => n.title)).not.toContain('Вывод держится на одном месяце');
  });
  test('отдельный месяц даёт тот же коэффициент, что и расчёт без этого месяца', async () => {
    const o = await runModel(months(0, true), spec([{ v: 'month.2020-03' }]));
    const { cols, rows } = o.model!.data!;
    const at = (name: string) => cols.indexOf(name);
    const kept = rows.filter((r) => r[at('m2020_03')] === 0) as number[][];
    expect(rows.length - kept.length).toBe(1);
    const clean = fit({
      y: Float64Array.from(kept, (r) => r[at('d_ln_imports')]),
      x: [{ name: 'x', v: Float64Array.from(kept, (r) => r[at('d_ln_fx_usd')]) }],
      method: 'ols',
      cov: { kind: 'classic' },
    });
    const c = o.model!.cols[0].coefs.find((k) => k.name === 'd_ln_fx_usd')!;
    expect(c.beta).toBeCloseTo(clean.beta[clean.names.indexOf('x')], 9);
    expect(c.se).toBeCloseTo(clean.se[clean.names.indexOf('x')], 9);
    expect(o.model!.cols[0].coefs.map((k) => plain(k.label))).toContain('Март 2020 года');
  });
  test('HC3 у отдельного месяца не определена, у остальных такая же, как без этого месяца', async () => {
    const o = await runModel(months(0, true), spec([{ v: 'month.2020-03' }], 'hc3'));
    const { cols, rows } = o.model!.data!;
    const at = (name: string) => cols.indexOf(name);
    const kept = rows.filter((r) => r[at('m2020_03')] === 0) as number[][];
    const clean = fit({ y: Float64Array.from(kept, (r) => r[at('d_ln_imports')]), x: [{ name: 'x', v: Float64Array.from(kept, (r) => r[at('d_ln_fx_usd')]) }], method: 'ols', cov: { kind: 'hc3' } });
    const c = o.model!.cols[0].coefs;
    expect(c.find((k) => k.name === 'm2020_03')!.se).toBeNaN();
    expect(c.find((k) => k.name === 'd_ln_fx_usd')!.se).toBeCloseTo(clean.se[clean.names.indexOf('x')], 9);
  });
});

// ---------- Событие у пар стран ----------

/** 12 стран, 6 лет; событие с пятого года у четырёх пар, одна из них в сто раз больше остальных */
function pairs(big: number, small: number): Frame {
  const N = 12;
  const T = 6;
  const e = noise(3);
  const rows: { i: number; j: number; t: number }[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i !== j) for (let t = 0; t < T; t++) rows.push({ i, j, t });
  const hit = (r: { i: number; j: number }) => r.i === 0 && r.j >= 1 && r.j <= 4;
  const col: Record<string, Float64Array> = {
    v: Float64Array.from(rows, (r) => {
      const size = (r.i + 1) * (r.j + 2) * (hit(r) && r.j === 1 ? 100 : 1) * (1 + 0.1 * r.t);
      const jump = hit(r) && r.t >= 4 ? (r.j === 1 ? big : small) : 0;
      return 1000 * size * Math.exp(jump + 0.02 * e());
    }),
    event: Float64Array.from(rows, (r) => (hit(r) && r.t >= 4 ? 1 : 0)),
  };
  const key = { i: (r: (typeof rows)[0]) => r.i, j: (r: (typeof rows)[0]) => r.j, t: (r: (typeof rows)[0]) => r.t, it: (r: (typeof rows)[0]) => r.i * T + r.t, jt: (r: (typeof rows)[0]) => r.j * T + r.t, ij: (r: (typeof rows)[0]) => r.i * N + r.j };
  return {
    kind: 'pairs',
    n: rows.length,
    time: Int32Array.from(rows, (r) => 2015 + r.t),
    unit: Int32Array.from(rows, key.ij),
    inside: new Uint8Array(rows.length).fill(1),
    raw: (v) => col[v],
    ids: (k) => Int32Array.from(rows, key[k as keyof typeof key]),
    label: (r) => `${rows[r].i} → ${rows[r].j}, ${2015 + rows[r].t}`,
    period: (r) => String(2015 + rows[r].t),
    keys: [],
    lost: [],
    gaps: [],
    sources: [],
    records: rows.length,
    span: [2015, 2020],
    treated: Uint8Array.from(rows, (r) => (hit(r) ? 1 : 0)),
  } as Frame;
}
const event: ModelColumn = { y: { v: 'v' }, x: [{ v: 'event' }], method: 'ppml', fe: ['it', 'jt', 'ij'], se: 'cluster', cluster: ['ij'] };

describe('держится ли вывод на одной паре стран', () => {
  const look = (f: Frame) => {
    const m = estimate(f, event, { event: 'Событие' }, '(1)');
    const c = toColumn(f, m, { event: 'Событие' });
    return { m, h: hinge(f, m, main(f, m, c)[0])! };
  };
  test('большая пара тянет общий эффект: без неё он втрое меньше', () => {
    const { m, h } = look(pairs(Math.log(3), Math.log(1.3)));
    expect(m.out.beta[0]).toBeGreaterThan(0.8);
    expect(h.without).toBe('без пары 0 → 1');
    expect(h.cut.beta).toBeCloseTo(Math.log(1.3), 1);
    expect(h.breaks).toBe(true);
  });
  test('у всех пар одинаковый эффект: вывод устойчив', () => {
    expect(look(pairs(Math.log(1.5), Math.log(1.5))).h.breaks).toBe(false);
  });
});

describe('самый влиятельный месяц', () => {
  test('находится точно и тогда, когда у месяца большой рычаг по другой переменной', async () => {
    // Два ряда, которые резко двигаются в одном и том же месяце: формула без рычага второй переменной выбирает не тот месяц
    const [a, b, e] = [noise(4), noise(4 + 100), noise(4 + 200)];
    const n = 60;
    const z = Array.from({ length: n }, (_, t) => (t === 20 ? 9 : b()));
    const x = z.map((v, t) => (t === 20 ? 5.5 : 0.5 * v + a()));
    const y = x.map((v, t) => 0.3 * v + (t === 20 ? 2 : 0) + e());
    const col: Record<string, Float64Array> = { y: Float64Array.from(y), x: Float64Array.from(x), z: Float64Array.from(z) };
    const beta = (skip: number) => {
      const keep = (v: Float64Array) => v.filter((_, t) => t !== skip);
      return fit({ y: keep(col.y), x: [{ name: 'x', v: keep(col.x) }, { name: 'z', v: keep(col.z) }], method: 'ols', cov: { kind: 'classic' } }).beta[1];
    };
    const full = beta(-1);
    const shift = Array.from({ length: n }, (_, t) => Math.abs(beta(t) - full));
    const top = shift.indexOf(Math.max(...shift));
    const f = { kind: 'series', n, time: Int32Array.from(y, (_, t) => t), unit: new Int32Array(n), inside: new Uint8Array(n).fill(1), raw: (v: string) => col[{ 'cbr.m': 'y', 'fx.USD': 'x', brent: 'z' }[v]!], ids: () => new Int32Array(n), label: String, period: (t: number) => `${2015 + Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`, keys: [], lost: [], gaps: [], sources: [], records: n, span: [2015, 2019] } as unknown as Frame;
    const m = estimate(f, { y: { v: 'cbr.m' }, x: [{ v: 'fx.USD' }, { v: 'brent' }], method: 'ols', fe: [], se: 'classic' }, {}, '(1)');
    const h = hinge(f, m, toColumn(f, m, {}).coefs.find((c) => c.name.includes('usd'))!)!;
    expect(h.full.beta).toBeCloseTo(full, 10);
    expect(h.cut.beta).toBeCloseTo(beta(top), 8);
  });
});

describe('кривая с квадратом', () => {
  const curve = (at: number, up = 1) => {
    const e = noise(3);
    const n = 200;
    const x = Float64Array.from({ length: n }, (_, t) => 1 + (4 * t) / n);
    const y = x.map((v) => up * (v - at) ** 2 + 0.2 * e());
    const f = { kind: 'panel', n, time: new Int32Array(n).fill(2015), unit: Int32Array.from(x, (_, t) => t), inside: new Uint8Array(n).fill(1), raw: (v: string) => (v === 'txk' ? y : x), ids: () => new Int32Array(n), label: String, period: String, keys: [], lost: [], gaps: [], sources: [], records: n, span: [2015, 2015] } as unknown as Frame;
    const m = estimate(f, { y: { v: 'txk' }, x: [{ v: 'NE.TRD.GNFS.ZS' }, { v: 'NE.TRD.GNFS.ZS', sq: true }], method: 'ols', fe: [], se: 'classic' }, {}, '(1)');
    return { ends: [...m.turns.values()][0].ends, say: plain(toColumn(f, m, {}).coefs[2].say!) };
  };
  test('поворот посередине данных: обе ветви видны', () => {
    expect(Math.max(...curve(3).ends)).toBeLessThan(0.001);
    expect(curve(3).say).toMatch(/^Кривая изогнута как U: сначала снижение, потом рост\. Поворот/);
    expect(curve(3, -1).say).toMatch(/^Кривая изогнута как перевёрнутая U/);
  });
  test('поворот у края: рост виден, а снижение не доказано, и U сайт не объявляет', () => {
    const { ends, say } = curve(0.9);
    expect(ends[0]).toBeGreaterThan(0.1);
    expect(ends[1]).toBeLessThan(0.001);
    expect(say).toMatch(/^При больших значениях рост виден, а снижение при малых не доказано \(p = .*форма U под вопросом/);
    expect(curve(5.1, -1).say).toMatch(/^При малых значениях рост виден, а снижение при больших не доказано/);
  });
  test('ветвь на уровне 10 %: названа именно слабая', () => {
    const say = (beta: number, ends: [number, number]) => plain(sayCoef({ data: 'panel', method: 'ols', y: { v: 'txk' }, names: {} }, { v: 'NE.TRD.GNFS.ZS', sq: true }, { beta, p: 0.001 }, { linear: false, ends }));
    expect(say(1, [0.08, 0.01])).toMatch(/Снижение при этом видно только на уровне 10 %/);
    expect(say(1, [0.01, 0.08])).toMatch(/Рост при этом виден только/);
    expect(say(-1, [0.08, 0.01])).toMatch(/Рост при этом виден только/);
    expect(say(-1, [0.01, 0.08])).toMatch(/Снижение при этом видно только/);
  });
});

describe('метод инструментов в модели', () => {
  const iv = (instruments: ModelColumn['x']): ModelSpec => {
    const s = spec();
    return { ...s, cols: [{ ...s.cols[0], method: 'iv', endogenous: [s.cols[0].x[0].v], instruments }] };
  };
  const own = spec().cols[0].x[0];

  test('таблица показывает силу инструмента, а методика первый шаг', async () => {
    const o = await runModel(months(-0.5, false), iv([{ ...own, lag: 1 }, { ...own, lag: 2 }]));
    const rows = o.model!.cols[0].stats.map((s) => s.label);
    expect(rows.some((r) => r.startsWith('F первого шага'))).toBe(true);
    expect(rows).toContain('Тест Саргана');
    expect(rows).not.toContain('R²');
    expect(o.method.formulas).toHaveLength(2);
    expect(o.notes.map((n) => n.title)).toEqual(expect.arrayContaining(['Слабые инструменты', 'Инструмент надо обосновать словами']));
  });

  test('переменная не может быть инструментом для самой себя', async () => {
    await expect(runModel(months(-0.5, false), iv([own]))).rejects.toThrow('Не выбран ни один инструмент');
  });
});

describe('проверки месячных рядов', () => {
  const run = (task: ModelSpec['task'], y: ModelColumn['y'], x: ModelColumn['x']) => {
    const s = spec();
    return runModel(months(-0.8, false), { ...s, task, cols: [{ ...s.cols[0], y, x }] });
  };
  const flat = (v: string) => ({ v, ln: true });

  test('накопленная сумма случайных шагов блуждает, а её изменения нет', async () => {
    const o = await run('unitroot', flat('cbr.m'), [flat('fx.USD')]);
    expect(o.say).toHaveLength(2);
    expect(o.say[0]).toMatch(/блуждает и не возвращается/);
    expect(o.model!.cols).toHaveLength(0);
    expect(o.model!.tests).toHaveLength(8);
  });

  test('независимые шаги не дают долгосрочной связи, и сайт предупреждает о ложной регрессии', async () => {
    const o = await run('coint', flat('cbr.m'), [flat('fx.USD')]);
    expect(o.model!.tests.map((t) => t.id)).toEqual(expect.arrayContaining(['eg', 'jo0', 'bounds']));
    // коэффициенты связи, которой нет, не показываем
    expect(o.model!.cols).toHaveLength(0);
    expect(o.notes.map((n) => n.title)).toContain('Регрессия уровней может быть ложной');
    // то же предупреждение получает и обычная регрессия уровней, а регрессия изменений нет
    expect((await run(undefined, flat('cbr.m'), [flat('fx.USD')])).notes.map((n) => n.title)).toContain('Связь может быть ложной');
    expect((await run(undefined, D('cbr.m'), [D('fx.USD')])).notes.map((n) => n.title)).not.toContain('Связь может быть ложной');
  });

  test('для блуждающих рядов причинность проверяется с лишним лагом', async () => {
    const o = await run('var', flat('cbr.m'), [flat('fx.USD')]);
    expect(o.model!.tests[0].statName).toMatch(/^χ²/);
    expect(o.model!.paths).toHaveLength(1);
    expect((await run('var', D('cbr.m'), [D('fx.USD')])).model!.tests[0].statName).toMatch(/^F/);
  });

  test('причинность, которую создали один или два месяца, не выдаётся за вывод', async () => {
    // скачок курса, а через месяц провал импорта; в остальные месяцы ряды независимы
    const store = months(0, false, true);
    const s = spec();
    const o = await runModel(store, { ...s, task: 'var', cols: [{ ...s.cols[0], y: D('cbr.m'), x: [D('fx.USD')] }] });
    expect(o.model!.tests[0].p).toBeLessThan(0.001);
    expect(plain(o.model!.tests[0].say)).toMatch(/Вывод ненадёжен: с отдельной переменной для (марта|апреля) 2020 года/);
    expect(plain(o.say.join(' '))).toMatch(/не подтверждается/);
    expect(o.notes[0].title).toBe('Часть выводов держится на одном или двух месяцах');
  });

  test('причинность во всех месяцах остаётся выводом', async () => {
    const s = spec();
    const o = await runModel(months(-0.8, false, false, 1), { ...s, task: 'var', cols: [{ ...s.cols[0], y: D('cbr.m'), x: [D('fx.USD')] }] });
    expect(plain(o.say[0])).toMatch(/^Прошлые значения .* помогают предсказать/);
    expect(o.notes.map((n) => n.title)).not.toContain('Часть выводов держится на одном или двух месяцах');
  });

  test('событие в месячной регрессии считается и проверяется на один месяц', async () => {
    const s = spec();
    const o = await runModel(months(-0.8, false, false, 1), { ...s, task: 'reg', event: { year: 2020, month: 3, label: 'Событие' }, cols: [{ ...s.cols[0], y: D('cbr.m'), x: [D('fx.USD'), { v: 'event' }] }] });
    expect(o.model!.cols[0].coefs.map((c) => c.name)).toContain('event');
  });

  test('событие в проверках не участвует', async () => {
    await expect(run('break', D('cbr.m'), [{ v: 'event' }])).rejects.toThrow(/Событие/);
  });
});
