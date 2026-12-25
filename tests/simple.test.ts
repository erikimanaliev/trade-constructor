import { describe, expect, it } from 'vitest';
import { kaplanMeier, spells } from '@/engine/calc/survival';
import { INDICATOR } from '@/engine/catalog';
import type { Outcome } from '@/engine/outcome';
import type { Params } from '@/engine/recipe';
import { runRecipe } from '@/engine/run';
import { CODES, miniFiles, miniStore, ROWS } from './helpers/mini';

const files = () => {
  const f = miniFiles();
  const list = (heads: Record<string, string>) => heads;
  f.set('refs/classes.json', {
    2012: {
      lall: list({ pp: '2709', rb1: '0406', rb2: '', lt1: '61', lt2: '', mt1: '8703', mt2: '', mt3: '', ht1: '8517', ht2: '', un: '' }),
      unctad: list({ food: '04', agri: '', ores: '', gold: '7108', fuels: '27', manuf: '61 85 87', un: '' }),
      bec: list({ int: '7108 2709', cap: '8517', con: '0406 61', fuel: '', cars: '8703', un: '' }),
    },
  });
  f.set('gravity/pairs.parquet', { i: [CODES.KGZ, CODES.KGZ], j: [CODES.RUS, CODES.KAZ], dist: [3000, 200] } as never);
  return f;
};
const run = async (id: string, extra: Partial<Params> = {}): Promise<Outcome> =>
  (await runRecipe(miniStore(files()), { v: 1, mode: 'indicator', id, p: { ...INDICATOR.get(id)!.defaults, years: [2012, 2014], ...extra }, view: {} })).outcome;
const line = (o: Outcome, row: string) => {
  const w = o.table!.axis.labels.length;
  const i = o.table!.rows.findIndex((r) => r.id === row);
  return Array.from(o.table!.y.subarray(i * w, (i + 1) * w));
};
const near = (got: number[], want: number[]) => {
  expect(got.length).toBe(want.length);
  got.forEach((x, i) => (Number.isNaN(want[i]) ? expect(x).toBeNaN() : expect(x).toBeCloseTo(want[i], 6)));
};

describe('выживаемость', () => {
  it('отрезки: начатые до первого года не берём, пропуск обрывает наблюдение, но не торговлю', () => {
    expect(spells([5, 5, 0, 3, 0, 2, 2])).toEqual([{ from: 3, years: 1, ended: true }, { from: 5, years: 2, ended: false }]);
    expect(spells([0, 1, NaN, 1, 0])).toEqual([{ from: 1, years: 1, ended: false }]);
  });

  it('таблица дожития посчитана на бумаге', () => {
    // Четыре отрезка: один год и конец, один год и не виден дальше, два года и конец, три года и не виден
    const t = kaplanMeier([{ years: 1, ended: true }, { years: 1, ended: false }, { years: 2, ended: true }, { years: 3, ended: false }]);
    expect([...t.risk]).toEqual([4, 2]);
    expect([...t.ended]).toEqual([1, 1]);
    near([...t.alive], [3 / 4, 3 / 8]);
    near([...t.se], [(3 / 4) * Math.sqrt(1 / 12), (3 / 8) * Math.sqrt(1 / 12 + 1 / 2)]);
    // Что было после третьего года, не видно ни у кого: «100 % дожили» здесь было бы выдумкой
    expect(kaplanMeier([{ years: 1, ended: false }]).alive.length).toBe(0);
  });
});

describe('товары по классам', () => {
  it('уровень технологий: Кыргызстан вывозит футболки, машины и золото', async () => {
    const o = await run('tech', { countries: ['KGZ'] });
    near(line(o, 'lt'), [100 / 500, 100 / 650, 150 / 1000]);
    near(line(o, 'mt'), [0, 50 / 650, 600 / 1000]);
    near(line(o, 'un'), [400 / 500, 500 / 650, 250 / 1000]);
  });

  it('золото по ЮНКТАД это сырьё', async () => {
    near(line(await run('commodity', { countries: ['KGZ'] }), 'KGZ'), [0.8, 500 / 650, 0.25]);
  });

  it('без шести знаков позиция делится по составу мировой торговли', async () => {
    const o = await run('hightech', { countries: ['DEU'], variant: 'mht' });
    near(line(o, 'DEU'), [1, 1, 1]);
    expect(o.notes.some((n) => /приблизительно/.test(n.title))).toBe(true);
  });
});

describe('простые показатели', () => {
  it('дальность: веса по торговле, километры из базы расстояний', async () => {
    near(line(await run('distance', { countries: ['KGZ'] }), 'KGZ'), [(100 * 3000 + 400 * 200) / 500, (150 * 3000 + 500 * 200) / 650, (750 * 3000 + 250 * 200) / 1000]);
  });

  it('взаимная зависимость: у каждой страны свой знаменатель', async () => {
    const o = await run('mutual', { countries: ['KGZ'], partner: 'CHN', years: [2014, 2014] });
    near(line(o, 'KGZ'), [1200 / 2200]);
    near(line(o, 'CHN'), [1200 / 3600]);
    expect(o.say[1]).toContain('раза больше');
  });

  it('баланс к ВВП: нет ВВП за 2014 год, нет и ответа', async () => {
    // ВВП в долларах, торговля в тысячах
    near(line(await run('balance-gdp', { countries: ['KGZ'] }), 'KGZ'), [(500 - 400) / 2e4, (650 - 700) / 4e4, NaN]);
  });

  it('структурный сдвиг: неизвестный партнёр выпадает из обоих лет, а не выглядит переменой', async () => {
    // Россия ввозит из Беларуси только в 2012 году, дальше эта торговля неизвестна
    const o = await run('shift', { countries: ['RUS'], base: 2012 });
    const [a, b] = [[500, 1500, 100], [700, 1300, 150]].map((l) => l.map((x) => x / l.reduce((s, y) => s + y, 0)));
    near(line(o, 'RUS').slice(0, 2), [0, a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) / 2]);
  });

  it('новые и пропавшие: рост с половины порога новым товаром не считается', async () => {
    const rows = [...ROWS, ['KGZ', 'KAZ', 40610, 2012, 60, 6], ['KGZ', 'KAZ', 40610, 2014, 120, 12]] as typeof ROWS;
    const f = miniFiles(rows);
    const p = { ...INDICATOR.get('newgoods')!.defaults, countries: ['KGZ'], years: [2012, 2014] as [number, number], n: 100 };
    const { outcome: o } = await runRecipe(miniStore(f), { v: 1, mode: 'indicator', id: 'newgoods', p, view: {} });
    expect(o.columns!.rows.map((r) => r.id)).toEqual(['8703']);
    expect(o.columns!.texts![0].v).toEqual(['появился']);
  });
});
