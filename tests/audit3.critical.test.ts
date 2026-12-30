import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { diskStore } from '../scripts/node-store';
import { margins, others } from '@/engine/calc/margins';
import { runModel } from '@/engine/model';
import { named } from '@/engine/model/design';
import type { ModelSpec, Params, Recipe, Term } from '@/engine/recipe';
import { runRecipe } from '@/engine/run';
import { fit } from '@/engine/stats/fit';
import cases from './fixtures/separation.json';

/** Три критические ошибки третьего аудита. Эталоны посчитаны отдельно, на Python, из исходных рядов */
const indicator = (id: string, p: Params): Recipe => ({ v: 1, mode: 'indicator', id, p, view: {} });
const close = (got: number, want: number, tol = 1e-5) => expect(Math.abs(got / want - 1), `${got} вместо ${want}`).toBeLessThan(tol);

describe('TC-429: инструменты заменяют только выбранную переменную', () => {
  const spec = (instruments: Term[], endogenous = ['brent']): ModelSpec => ({
    data: 'series', sample: { years: [2015, 2020] },
    cols: [{ method: 'iv', y: { v: 'fx.USD', ln: true, d: true }, x: [{ v: 'brent' }, { v: 'brent', lag: 1 }], fe: [], se: 'hc1', endogenous, instruments }],
  });
  const lag = (n: number): Term => ({ v: 'brent', lag: n });
  const coefs = async (s: ModelSpec) => new Map((await runModel(diskStore(), s)).model!.cols[0].coefs.map((c) => [c.name, c]));

  // linearmodels 7.1, IV2SLS(cov_type="robust", debiased=True) на data/oil/brent.json и data/cbr/fx.json, 72 месяца
  test('два инструмента: лаг остаётся внешним', async () => {
    const c = await coefs(spec([lag(2), lag(3)]));
    close(c.get('brent')!.beta, -0.00720813677431);
    close(c.get('brent')!.se, 0.00261958039775);
    close(c.get('brent')!.p, 0.00756879320326, 1e-4);
    close(c.get('l1_brent')!.beta, 0.00681420183031);
    close(c.get('l1_brent')!.se, 0.00224831295032);
  });
  test('одного инструмента хватает на одну переменную', async () => {
    const c = await coefs(spec([lag(2)]));
    close(c.get('brent')!.beta, -0.00805649823993);
    close(c.get('l1_brent')!.p, 0.00680626000515, 1e-4);
  });
  test('методика и код называют ту же одну переменную', async () => {
    const o = await runModel(diskStore(), spec([lag(2), lag(3)]));
    expect(o.model!.code.py).toContain('| brent ~ l2_brent + l3_brent');
    expect(o.model!.code.r).toMatch(/ivreg\(d_ln_fx_usd ~ brent \+ l1_brent \| l2_brent \+ l3_brent \+ l1_brent/);
    expect(o.method.text.join(' ')).toMatch(/Переменную «нефть Brent» заменяют/i);
  });
  test('имя столбца точное, старый код переменной без преобразований тоже понятен', () => {
    const list = (['', 'ln', 'lag'] as const).map((k) => ({ name: { '': 'gdp', ln: 'ln_gdp', lag: 'l1_gdp' }[k], t: { v: 'NY.GDP', ...(k === 'ln' ? { ln: true } : k === 'lag' ? { lag: 1 } : {}) } as Term }));
    const names = (ids: string[], l = list) => named(l, ids).map((x) => x.name);
    expect(names(['l1_gdp'])).toEqual(['l1_gdp']);
    expect(names(['gdp'])).toEqual(['gdp']);
    expect(names(['NY.GDP'])).toEqual(['gdp']);
    expect(names(['NY.GDP'], list.slice(1))).toEqual(['ln_gdp', 'l1_gdp']);
    expect(names(['чужая'])).toEqual([]);
  });
});

describe('TC-436: глубина экспорта без конкурентов', () => {
  const f32 = Math.fround;
  test('разность двух округлённых сумм это не торговля', () => {
    // BACI, Китай -> Пакистан, позиция 8401 за 2024 год: 264562,828 + 261,682, других поставщиков нет
    const own = f32(264562.828) + f32(261.682);
    const world = f32(264824.51);
    expect(world - own).not.toBe(0);
    expect(others(world, own)).toBe(0);
    const m = margins(new Map([['8401', [own]]]), new Map([['8401', [world]], ['9999', [f32(500)]]]), 1);
    expect(m.int[0]).toBeNaN();
    expect(m.ext[0]).toBe(0);
    expect(m.alone[0]).toBe(1);
  });
  test('настоящий мелкий конкурент остаётся', () => {
    expect(others(f32(1000.5), f32(1000))).toBeCloseTo(0.5, 6);
    expect(others(f32(264824.51), f32(264000))).toBeGreaterThan(800);
    const m = margins(new Map([['a', [f32(1000)]]]), new Map([['a', [f32(1002.5)]]]), 1);
    close(m.int[0], 400);
    expect(m.alone[0]).toBe(0);
  });
  test.skipIf(!existsSync('.baci'))('на данных BACI: Пакистан 8401, Монголия 3604, Вьетнам 8601', async () => {
    for (const [partner, product, years] of [['PAK', '8401', [2023, 2024]], ['MNG', '3604', [2022, 2023]], ['VNM', '8601', [2023, 2024]]] as const) {
      const run = async () => (await runRecipe(diskStore(), indicator('margins', { countries: ['CHN'], partner, products: [product], years: [...years], level: 4, variant: 'int' }))).outcome;
      const o = await run().catch((e: Error) => e);
      if (o instanceof Error) expect(o.message).toMatch(/больше никто не поставляет/);
      else {
        expect(Math.max(...o.table!.y.filter(Number.isFinite))).toBeLessThan(1e6);
        expect(o.notes.some((n) => n.title === 'Других поставщиков нет')).toBe(true);
        expect(o.say[0]).toContain(`за ${years[0]} год`);
      }
    }
  }, 60_000);
});

describe('TC-437: разделение в PPML', () => {
  // Химия, 2024 год: экспортёр, торговля, ln расстояния, общий язык, близость религий
  const rows = [
    [0, 0, 9.380758024267314, 0, 0.22300000488758087], [0, 0, 7.462789157412448, 1, 0.26600000262260437], [0, 1.2960000038146973, 7.651595573857601, 1, 0.2549999952316284], [0, 0, 9.445175311879977, 1, 0.1379999965429306],
    [1, 0, 9.209540051805414, 0, 0.06199999898672104], [1, 2234.4541015625, 6.349138991379798, 1, 0.1770000010728836], [1, 6290.7998046875, 5.187385805840755, 1, 0.0729999989271164], [1, 0, 9.261508658550582, 1, 0.07999999821186066],
    [2, 0, 9.672941671455156, 0, 0.09000000357627869], [2, 0, 9.516058806914062, 1, 0.210999995470047], [2, 0, 9.52405562147478, 1, 0.10400000214576721], [2, 128.1020050048828, 9.593764349207467, 1, 0.09700000286102295],
  ];
  const col = (k: number, list = rows) => Float64Array.from(list, (r) => r[k]);
  const run = (list = rows, x = ['ln_dist', 'lang', 'relig']) =>
    fit({ y: col(1, list), x: x.map((name) => ({ name, v: col({ ln_dist: 2, lang: 3, relig: 4 }[name]!, list) })), method: 'ppml', fe: [{ name: 'i', id: Int32Array.from(list, (r) => r[0]) }], cov: { kind: 'hc1' } });

  test('бесконечный коэффициент не показывается, остальные как в statsmodels на строках без отделённых нулей', () => {
    const r = run();
    expect(r.names).toEqual(['ln_dist', 'relig']);
    expect(r.endless).toEqual(['lang']);
    expect([r.n, r.separated, r.apart]).toEqual([9, 3, [0, 4, 8]]);
    expect(r.converged).toBe(true);
    // statsmodels 0.15, glm Пуассона с эффектами экспортёров, HC1 с поправкой n/(n-k)
    close(r.beta[0], -1.39492610077, 1e-7);
    close(r.se[0], 0.439248569211, 1e-6);
    close(r.p[0], 0.00149470260515, 1e-5);
    close(r.beta[1], 5.23819785298, 1e-6);
    close(r.se[1], 5.19462509174, 1e-6);
  });
  test('без разделения ничего не убирается: у нулей языка есть торговля', () => {
    const r = run(rows.map((v, k) => (k === 4 ? [1, 3, ...v.slice(2)] : v)));
    expect(r.names).toEqual(['ln_dist', 'lang', 'relig']);
    expect([r.n, r.separated, r.apart, r.endless]).toEqual([12, 0, undefined, undefined]);
    expect(Math.abs(r.beta[1])).toBeLessThan(15);
  });
  test('150 случайных выборок: остаются ровно те строки, что и по линейному программированию', () => {
    // pipeline/crosscheck/separation_fixtures.py. Раньше сайт и пропускал отделённые нули, и убирал обычные
    const wrong = cases.flatMap((c, k) => {
      const r = fit({ y: Float64Array.from(c.y), x: c.x.map((v, q) => ({ name: `x${q}`, v: Float64Array.from(v) })), method: 'ppml', fe: c.fe.map((id, q) => ({ name: `f${q}`, id })), cov: { kind: 'hc1' } });
      return r.used.join() === c.used.join() ? [] : [k];
    });
    expect(wrong).toEqual([]);
  });
  test('две строки с нулями тянут коэффициент в разные стороны: конечная оценка есть, хотя предсказания крошечные', () => {
    // y = 0 при x = 40 и x = -40, торговля только при x = 0: правдоподобие падает в обе стороны
    const r = fit({ y: Float64Array.of(5, 7, 6, 0, 0), x: [{ name: 'x', v: Float64Array.of(0, 0, 0, 40, -40) }, { name: 'z', v: Float64Array.of(0, 0, 0, 1, 1) }, { name: 'w', v: Float64Array.of(1, 2, 3, 1, 2) }], method: 'ppml', cov: { kind: 'hc1' } });
    // Комбинация 40z - x равна нулю там, где торговля есть, а нули двигает только в одну сторону: это разделение, и z конечной оценки не имеет
    expect(r.names).not.toContain('z');
    const q = fit({ y: Float64Array.of(5, 7, 6, 0, 0), x: [{ name: 'x', v: Float64Array.of(0, 0, 0, 1, -1) }], method: 'ppml', cov: { kind: 'hc1' } });
    expect(q.names).toEqual(['const', 'x']);
    expect(q.separated).toBe(0);
    expect(q.beta[1]).toBeCloseTo(0, 6);
  });
});
