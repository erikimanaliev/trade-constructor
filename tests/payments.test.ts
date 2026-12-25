import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { INDICATORS } from '@/engine/catalog';
import { PAYMENT_INDICATORS } from '@/engine/catalog/payments';
import { change } from '@/engine/say';
import type { Block, Params, Recipe } from '@/engine/recipe';
import { runRecipe } from '@/engine/run';
import { kindsOf } from '@/ui/view';
import { diskStore } from '../scripts/node-store';
import { miniFiles, miniStore } from './helpers/mini';

/**
 * Услуги, переводы и прямые инвестиции. Числа в этом файле ВЫДУМАНЫ, чтобы ответ считался в уме:
 * в data/ они не попадают. Настоящие ряды проверяются в конце файла.
 */
const usd = { unit: 'долл. США', money: true, from: 2012, to: 2015, countries: 3 };
const FAKE: Record<string, [string, Record<string, (number | null)[]>]> = {
  'BX.GSR.NFSV.CD': ['Экспорт услуг', { RUS: [20e9, 30e9, 40e9, 50e9], KAZ: [4e9, null, 6e9, 8e9] }],
  'BM.GSR.NFSV.CD': ['Импорт услуг', { RUS: [50e9, 60e9, 30e9, 80e9], KAZ: [5e9, 5e9, 5e9, null] }],
  'BX.GSR.GNFS.CD': ['Экспорт товаров и услуг, платёжный баланс', { RUS: [200e9, 300e9, 400e9, 200e9], KAZ: [40e9, 40e9, 40e9, 40e9] }],
  'BX.TRF.PWKR.CD.DT': ['Денежные переводы, получено', { RUS: [1e9, 2e9, 3e9, 4e9], KGZ: [2e9, 0, null, 3e9] }],
  'BM.TRF.PWKR.CD.DT': ['Денежные переводы, отправлено', { RUS: [10e9, 11e9, 12e9, 13e9] }],
  'BX.KLT.DINV.CD.WD': ['Прямые инвестиции, чистый приток', { RUS: [50e9, 20e9, -10e9, -40e9], KAZ: [-2e9, 4e9, 6e9, 3e9] }],
  'BM.KLT.DINV.CD.WD': ['Прямые инвестиции, чистый отток', { RUS: [30e9, -5e9, 10e9, 15e9] }],
  'NY.GDP.MKTP.CD': ['ВВП в текущих ценах', { RUS: [1000e9, 1000e9, 500e9, 800e9], KAZ: [200e9, 200e9, 200e9, 200e9], KGZ: [8e9, 8e9, 8e9, 10e9] }],
};

function store() {
  const f = miniFiles();
  f.set('wb/index.json', Object.fromEntries(Object.entries(FAKE).map(([code, [name]]) => [code, { name, ...usd }])));
  for (const [code, [, v]] of Object.entries(FAKE)) f.set(`wb/${code}.json`, { from: 2012, to: 2015, v });
  return miniStore(f);
}
const YEARS: [number, number] = [2012, 2015];
const run = async (id: string, p: Partial<Params>) => (await runRecipe(store(), { v: 1, mode: 'indicator', id, p: { years: YEARS, ...p }, view: {} } as Recipe)).outcome;
const own = async (expr: string, code: string, countries: string[]) => {
  const blocks: Block[] = [{ id: 'A', kind: 'macro', who: 'this', code }];
  return (await runRecipe(store(), { v: 1, mode: 'formula', sheet: { countries, years: YEARS, blocks, expr }, view: {} })).outcome;
};
const y = (o: Awaited<ReturnType<typeof run>>) => [...o.table!.y];

describe('чего в данных нет, того нет и в настройках', () => {
  test('ни партнёров, ни товаров, ни разбивки', () => {
    for (const i of PAYMENT_INDICATORS) expect([i.id, i.controls.map((c) => c.k).filter((k) => !['countries', 'years', 'flow'].includes(k))]).toEqual([i.id, []]);
  });
  test('источник один, BACI не участвует', () => {
    for (const i of PAYMENT_INDICATORS) {
      expect(i.sources).toEqual(['wb']);
      for (const flow of ['x', 'm', 'balance'] as const) expect(i.sheet!({ ...i.defaults, flow }).blocks.every((b) => b.kind === 'macro')).toBe(true);
    }
  });
  test('в каталоге три новые темы', () => {
    expect([...new Set(PAYMENT_INDICATORS.map((i) => i.group))]).toEqual(['services', 'remittances', 'fdi']);
    expect(PAYMENT_INDICATORS.every((i) => INDICATORS.includes(i))).toBe(true);
  });
});

describe('услуги', () => {
  test('экспорт, импорт и баланс в тысячах долларов', async () => {
    expect(y(await run('services', { countries: ['RUS'], flow: 'x' }))).toEqual([20e6, 30e6, 40e6, 50e6]);
    expect(y(await run('services', { countries: ['RUS'], flow: 'm' }))).toEqual([50e6, 60e6, 30e6, 80e6]);
    expect(y(await run('services', { countries: ['RUS'], flow: 'balance' }))).toEqual([-30e6, -30e6, 10e6, -30e6]);
  });
  test('пропуск остаётся пропуском и назван на экране', async () => {
    const o = await run('services', { countries: ['RUS', 'KAZ'], flow: 'balance' });
    expect(y(o)).toEqual([-30e6, -30e6, 10e6, -30e6, -1e6, NaN, 1e6, NaN]);
    const gaps = o.notes.find((n) => n.title === 'Каких чисел нет у Всемирного банка')!;
    expect(gaps.text).toContain('Экспорт услуг: Казахстан (2013)');
    expect(gaps.text).toContain('Импорт услуг: Казахстан (2015)');
  });
  test('доля считается к экспорту товаров и услуг из того же источника, и это написано', async () => {
    const o = await run('services-share', { countries: ['RUS', 'KAZ'] });
    expect(y(o)).toEqual([0.1, 0.1, 0.1, 0.25, 0.1, NaN, 0.15, 0.2]);
    expect(o.sources).toEqual(['wb']);
    expect(o.notes.some((n) => n.text.includes('BX.GSR.GNFS.CD') && n.text.includes('Всемирный банк'))).toBe(true);
  });
  test('у группы стран без одного участника суммы нет', async () => {
    const o = await run('services', { countries: ['u:eaeu'], flow: 'x' });
    expect(y(o).every(Number.isNaN)).toBe(true);
    expect(o.notes[0].level).toBe('stop');
  });
});

describe('переводы', () => {
  test('ноль и пропуск различаются', async () => {
    const o = await run('remittances-in', { countries: ['KGZ'] });
    expect(y(o)).toEqual([2e6, 0, NaN, 3e6]);
    expect(o.notes.find((n) => n.title.startsWith('Каких чисел нет'))!.text).toContain('Кыргызстан (2014)');
  });
  test('страна, о которой чисел нет совсем', async () => {
    const o = await run('remittances-out', { countries: ['RUS', 'TJK'] });
    expect(y(o).slice(4).every(Number.isNaN)).toBe(true);
    expect(o.say.join(' ')).toContain('Таджикистан: данных нет.');
    expect(o.notes.find((n) => n.title.startsWith('Каких чисел нет'))!.text).toContain('Таджикистан (2012–2015)');
  });
  test('к ВВП', async () => {
    const o = await run('remittances-gdp', { countries: ['KGZ'] });
    expect(y(o)).toEqual([0.25, 0, NaN, 0.3]);
    expect(o.table!.unit).toEqual({ k: 'share' });
  });
});

describe('инвестиции меньше нуля', () => {
  test('сумма и доля сохраняют знак, минус объяснён', async () => {
    const usdOut = await run('fdi-in', { countries: ['RUS', 'KAZ'] });
    expect(y(usdOut)).toEqual([50e6, 20e6, -10e6, -40e6, -2e6, 4e6, 6e6, 3e6]);
    const note = usdOut.notes.find((n) => n.title.startsWith('Минус в притоке'))!;
    expect(note.text).toContain('Россия (2014–2015), Казахстан (2012)');
    const share = await run('fdi-gdp', { countries: ['RUS'] });
    expect(y(share)).toEqual([0.05, 0.02, -0.02, -0.05]);
    expect(share.notes.some((n) => n.title.startsWith('Минус в притоке'))).toBe(true);
    expect((await run('fdi-out', { countries: ['RUS'] })).notes.find((n) => n.title.startsWith('Минус в оттоке'))!.text).toContain('Россия (2013)');
  });
  test('графики с долями от целого не предлагаются', async () => {
    expect(kindsOf(await run('fdi-in', { countries: ['RUS', 'KAZ'] }))).toEqual(['line', 'bar', 'heat', 'table']);
  });
  test('в тексте нет роста в процентах через ноль', async () => {
    const o = await run('fdi-in', { countries: ['RUS'] });
    expect(o.say[0]).toMatch(/^В 2015 году −40\sмлрд/);
    expect(o.say.join(' ')).not.toMatch(/рост|снижение|NaN|Infinity/);
    expect(change(50, -40, { k: 'money', cur: 'usd' })).toBeNull();
  });
  test('темп роста: от нуля и минуса его нет, о переходе через ноль сказано', async () => {
    const o = await own('РОСТ(A)', 'BX.KLT.DINV.CD.WD', ['RUS', 'KAZ']);
    expect(y(o).slice(0, 4).map((v) => (Number.isNaN(v) ? NaN : Math.round(v)))).toEqual([NaN, -60, -150, NaN]);
    expect(y(o).slice(4).map((v) => (Number.isNaN(v) ? NaN : Math.round(v)))).toEqual([NaN, NaN, 50, -50]);
    expect(o.notes.some((n) => n.title === 'Темп роста через ноль ничего не значит' && n.text.includes('Россия и Казахстан'))).toBe(true);
    expect(y(await own('CAGR(A; 2012; 2015)', 'BX.KLT.DINV.CD.WD', ['RUS'])).every(Number.isNaN)).toBe(true);
  });
  test('у остальных рядов этого предупреждения нет', async () => {
    expect((await own('РОСТ(A)', 'BX.TRF.PWKR.CD.DT', ['KGZ'])).notes.some((n) => n.title.includes('через ноль'))).toBe(false);
  });
});

describe('настоящие данные сайта', () => {
  // Сами числа Всемирный банк пересматривает, поэтому здесь проверяются связи между рядами, а не значения
  const FIVE = ['RUS', 'KAZ', 'KGZ', 'TJK', 'UZB'];
  const file = (code: string) => JSON.parse(readFileSync(`data/wb/${code}.json`, 'utf8')) as { from: number; to: number; v: Record<string, (number | null)[]> };
  const real = async (id: string, p: Partial<Params> = {}) => (await runRecipe(diskStore(), { v: 1, mode: 'indicator', id, p: { countries: FIVE, years: [1990, 2025], ...p }, view: {} } as Recipe)).outcome.table!;

  test('число есть ровно там, где оно есть у источника', async () => {
    for (const [id, code, flow] of [['services', 'BX.GSR.NFSV.CD', 'x'], ['services', 'BM.GSR.NFSV.CD', 'm'], ['remittances-in', 'BX.TRF.PWKR.CD.DT'], ['remittances-out', 'BM.TRF.PWKR.CD.DT'], ['fdi-in', 'BX.KLT.DINV.CD.WD'], ['fdi-out', 'BM.KLT.DINV.CD.WD']] as const) {
      const [t, f] = [await real(id, flow ? { flow } : {}), file(code)];
      const want = FIVE.flatMap((c) => t.axis.labels.map((l) => f.v[c]?.[Number(l) - f.from] ?? null)).map((v) => (v === null ? NaN : v / 1000));
      expect([id, [...t.y]]).toEqual([id, want]);
      expect(want.filter(Number.isFinite).length).toBeGreaterThan(100);
    }
  });
  test('приток инвестиций к ВВП сходится с готовой долей Всемирного банка', async () => {
    const [t, f] = [await real('fdi-gdp'), file('BX.KLT.DINV.WD.GD.ZS')];
    const w = t.axis.labels.length;
    const off = FIVE.flatMap((c, i) => t.axis.labels.flatMap((l, k) => {
      const [ours, theirs] = [t.y[i * w + k] * 100, f.v[c]?.[Number(l) - f.from] ?? null];
      return theirs === null || Math.abs(ours - theirs) < 0.01 ? [] : [`${c} ${l}: ${ours} и ${theirs}`];
    }));
    expect(off).toEqual([]);
  });
  test('услуги не больше всего экспорта', async () => {
    const known = [...(await real('services-share')).y].filter(Number.isFinite);
    expect(known.length).toBeGreaterThan(100);
    expect(known.every((v) => v > 0 && v < 1)).toBe(true);
  });
});
