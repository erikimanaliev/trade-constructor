import { describe, expect, test } from 'vitest';
import { diskStore } from '../scripts/node-store';
import type { ModelSpec, Recipe } from '@/engine/recipe';
import { REFS } from '@/engine/catalog/refs';
import { runRecipe } from '@/engine/run';
import { makeFile, type FileKind } from '@/export/index';
import type { ExportMeta } from '@/export/sources';
import cases from './fixtures/audit3-data.json';

/**
 * Оговорки к данным источников, третий аудит. Расчёт по этим числам верен, а сами числа сломаны, округлены,
 * относятся к другой территории или к другой денежной единице. Эталоны взяты у первичных источников:
 * WDI, UNESCO, WITS, UN Comtrade, национальная статистика.
 */
const all = cases as unknown as Record<string, Recipe[]>;
const clean = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const store = diskStore();
const get = (id: string, k = 0): Recipe => {
  const r = all[id][k];
  return 'mode' in r ? r : ({ v: 1, view: {}, mode: 'model', model: r as unknown as ModelSpec } as Recipe);
};
const run = async (r: Recipe) => {
  const { outcome: o } = await runRecipe(store, r);
  const w = o.table?.axis.labels.length ?? 0;
  return {
    o,
    say: clean(o.say.join('\n')),
    note: (title: string) => clean(o.notes.filter((n) => n.title.includes(title)).map((n) => n.text).join('\n')),
    row: (label: string) => { const i = o.table!.rows.findIndex((x) => x.label === label); return Array.from(o.table!.y.subarray(i * w, (i + 1) * w)); },
  };
};
const of = (id: string, k = 0) => run(get(id, k));
const params = (id: string, p: object, k = 0): Recipe => {
  const r = get(id, k) as Extract<Recipe, { mode: 'indicator' }>;
  return { ...r, p: { ...r.p, ...p } };
};
const macro = (codes: string[], countries: string[], years: [number, number], expr = 'A'): Recipe =>
  ({ v: 1, view: {}, mode: 'formula', sheet: { countries, years, blocks: codes.map((code, i) => ({ id: 'ABCD'[i], kind: 'macro', who: 'this', code })), expr } }) as Recipe;
const REMOVED = 'Часть чисел источника';

describe('сломанные числа источника', () => {
  // UNESCO: 0,317 % ВВП в 2006 году, а у Всемирного банка 31 741 590 000 %
  test('TC379: миллиарды процентов ВВП не показаны и причина названа', async () => {
    const { row, note, say } = await of('TC-379');
    expect(row('Венесуэла').every(Number.isNaN)).toBe(true);
    expect(say).not.toMatch(/рост|снижение/);
    expect(note(REMOVED)).toContain('Венесуэла (2005–2016)');
    expect((await run(macro(['GB.XPD.RSDV.GD.ZS'], ['ISR'], [2015, 2020]))).note(REMOVED)).toBe('');
  });
  // Национальные счета ООН: оборот товаров и услуг 49,6 % ВВП в 2011 году, у Всемирного банка ноль
  test('TC380: нули на месте пропусков не стали наблюдениями', async () => {
    const { row, note, say } = await of('TC-380');
    expect(row('Венесуэла')).toEqual([NaN, NaN, NaN, 50.75145]);
    expect(say).not.toContain('рост');
    expect(note(REMOVED)).toContain('Венесуэла (2009–2011)');
    for (const code of ['NE.EXP.GNFS.ZS', 'NE.IMP.GNFS.ZS', 'NV.AGR.TOTL.ZS', 'NE.CON.GOVT.ZS', 'NV.IND.MANF.ZS', 'NE.GDI.FTOT.ZS']) {
      const x = await run(macro([code], ['VEN'], [1990, 2011]));
      expect(x.row('Венесуэла').filter((v) => v === 0), code).toEqual([]);
      expect(x.row('Венесуэла')[0], code).toBeGreaterThan(5);
    }
  });
  // WDI и WITS: применяемый тариф Канады за 2021 год 2,35 %
  test('TC420: число убрал сайт, а не Всемирный банк', async () => {
    const { note, row } = await of('TC-420');
    expect(row('Канада')).toEqual([1.49, NaN, 1.37]);
    expect(note('Каких чисел нет')).toBe('');
    expect(note(REMOVED)).toContain('Канада (2021, у банка 2,35 %)');
    expect(note(REMOVED)).toContain('Это правило сайта');
    // Настоящий пропуск источника по-прежнему назван пропуском источника
    expect((await run(macro(['SL.UEM.TOTL.ZS'], ['UKR'], [2020, 2025]))).note('Каких чисел нет')).toContain('Украина');
  });
  // WDI 421,5 %, простое среднее 15,07 %; оценка Всемирного банка по таможне Непала 8,3 %
  test('TC486: скачок тарифа до 421,5 % помечен и в расчёте, и в модели', async () => {
    for (const k of [0, 1]) expect((await of('TC-486', k)).note('Средний тариф выглядит ошибочным')).toContain('Непал, 2008 год: 421,5 %');
    expect((await run(macro(['TM.TAX.MRCH.WM.AR.ZS'], ['NPL'], [2009, 2012]))).note('Средний тариф')).toBe('');
    // Высокий тариф, который подтверждает и простое среднее, не подозрителен
    expect((await run(macro(['TM.TAX.MRCH.WM.AR.ZS'], ['BGD'], [1994, 1994]))).note('Средний тариф')).toBe('');
    const model = { data: 'panel', sample: { countries: ['NPL', 'IND', 'BGD', 'LKA', 'IDN', 'THA', 'PHL', 'CHN'], years: [2005, 2012] }, cols: [{ y: { v: 'NY.GDP.MKTP.KD.ZG' }, x: [{ v: 'TM.TAX.MRCH.WM.AR.ZS' }], method: 'ols', fe: ['c'], se: 'classic' }] };
    expect((await run({ v: 1, view: {}, mode: 'model', model } as unknown as Recipe)).note('Средний тариф')).toContain('Непал');
  });
});

describe('единица и точность ряда', () => {
  // Банк Зимбабве: новая валюта с 5 апреля 2024 года, 2 498,7242 старых за одну
  test('TC433: курс до и после смены денег не сравнивают', async () => {
    const { say, note, row } = await of('TC-433');
    expect(row('Зимбабве')).toEqual([3266.332, 26.59619]);
    expect(say).toContain('Годы нельзя сравнивать');
    expect(say).not.toMatch(/снижение (на|в|больше)/);
    expect(note('сменилась денежная единица')).toContain('Зимбабве (с 2025 года)');
    // Германия перешла на евро в 1999 году, а Беларусь банк пересчитал назад сам
    expect((await run(macro(['PA.NUS.FCRF'], ['DEU'], [1995, 2005]))).say).toContain('Годы нельзя сравнивать');
    expect((await run(macro(['PA.NUS.FCRF'], ['DEU'], [2000, 2005]))).say).toMatch(/снижение на/);
    expect((await run(macro(['PA.NUS.FCRF'], ['BLR'], [2014, 2018]))).say).not.toContain('Годы нельзя сравнивать');
  });
  // Статистика Тувалу: вывоз 440 тыс. австралийских долларов в 2021 году
  test('TC507: ноль при точности в миллион', async () => {
    const { note } = await of('TC-507');
    expect(note('Торговля меньше точности')).toContain('Тувалу (2018–2021)');
    expect((await run(macro(['TX.VAL.MRCH.CD.WT'], ['KAZ'], [2018, 2021]))).note('Торговля меньше точности')).toBe('');
  });
  test('TC512: безработица названа оценкой МОТ', async () => {
    expect((await of('TC-512')).note('оценка МОТ')).toContain('не советует');
  });
  // PRODY: Сирия даёт 78,4763 % весов позиции 4304, а доход у неё последний за 2022 год
  test('TC487: год дохода назван', async () => {
    const list = await Promise.all(all['TC-487'].map(run));
    for (const [k, x] of list.entries()) {
      const p = (all['TC-487'][k] as Extract<Recipe, { mode: 'indicator' }>).p;
      const text = x.note('Доход взят за более ранний год');
      if (p.years[1] === 2022) expect(text).toBe('');
      else expect(text).toContain(p.products?.length ? 'Сирия, доход за 2022 год' : 'Сирия (2022)');
      if (p.products?.length && p.years[1] === 2024) {
        expect(text).toContain('78 % веса');
        expect(x.o.columns!.y[x.o.columns!.rows.findIndex((r) => r.id === '4304') * x.o.columns!.cols.length]).toBeCloseTo(9354.412754631516, 6);
      }
    }
  });
});

describe('разный охват', () => {
  // (779,057 млрд $) / (969,920 + 8,906 млрд $) = 79,59 % с Лихтенштейном
  test('TC478: таможенная территория шире страны', async () => {
    for (const [k, who] of [[0, 'Лихтенштейн'], [1, 'Монако'], [2, 'Пуэрто-Рико']] as const) expect((await of('TC-478', k)).note('к разной территории')).toContain(who);
    expect((await run(params('TC-478', { countries: ['DEU'] }))).note('к разной территории')).toBe('');
  });
  // WDI: 28 925,04 против готовых 40 373,82 $ на человека
  test('TC485: ВВП и население на разной территории', async () => {
    const own = await of('TC-485');
    expect(own.row('Кипр')[4]).toBeCloseTo(28925.0465, 3);
    expect(own.note('ВВП и население')).toContain('Кипр');
    expect(own.note('ВВП и население')).not.toMatch(/Мальта|Греция/);
    expect((await of('TC-485', 1)).note('ВВП и население')).toBe('');
    const model = { data: 'panel', sample: { countries: ['CYP', 'MLT', 'GRC', 'ITA', 'ESP', 'PRT'], years: [2005, 2020] }, cols: [{ y: { v: 'NY.GDP.MKTP.CD', ln: true }, x: [{ v: 'SP.POP.TOTL', ln: true }], method: 'ols', fe: [], se: 'classic' }] };
    expect((await run({ v: 1, view: {}, mode: 'model', model } as unknown as Recipe)).note('ВВП и население')).toContain('Кипр');
  });
  // Eurostat, только внешняя торговля: 37,69 %; сумма отчётов стран: 33,94 %
  test('TC497: доля услуг союза включает внутренние потоки', async () => {
    const { note, row, o } = await of('TC-497');
    expect(row('Евросоюз (27)')[0] * 100).toBeCloseTo(33.94119, 4);
    expect(note('Потоки между участниками')).toContain('Евросоюз (27)');
    expect(o.method.limits.join(' ')).toContain('группу стран как одно целое');
    expect((await run(params('TC-497', { countries: ['DEU'] }))).note('Потоки между участниками')).toBe('');
  });
  // UN Comtrade: 2 752 163 636 $ в годовом отчёте и 1 688 227 965 $ суммой месяцев
  test('TC516: годовой отчёт и сумма месяцев расходятся', async () => {
    for (const k of all['TC-516'].keys()) {
      const year = JSON.stringify(all['TC-516'][k]).includes('2024') ? 2024 : 2021;
      const text = (await of('TC-516', k)).note('Годовой и месячные отчёты');
      if (year === 2021) expect(text).toContain('в годовом отчёте 2,75 млрд $, а сумма всех двенадцати месяцев 1,69 млрд $');
      else expect(text).toBe('');
    }
  });
});

describe('литература', () => {
  const META: ExportMeta = { link: 'https://example.org/#/k/abc', site: 'https://example.org/', date: '2026-12-30', passports: { sources: { wb: { released: '2026-12-16', checked: '2026-12-23', period: ['1990', '2025'] } }, baci: { version: '202601', hs: 'HS2012', years: [2012, 2024] } } };
  test('TC417: в файлах сказано, какой текст на самом деле прочитан', async () => {
    const recipe = get('TC-417');
    const d = await runRecipe(store, recipe);
    const text = async (kind: FileKind) => String((await makeFile(kind, { store, recipe, outcome: d.outcome, run: d.run, meta: META } as never)).data);
    const md = await text('md');
    expect(md).toContain('Как сверены формулы');
    expect(md).toMatch(/Koenker R\., Bassett G\. 1978\. \[Сам источник не прочитан, сверено по программе .*quantreg/);
    expect(md).toContain('Полный текст открыть не удалось');
    expect(md).toContain('Сверено по открытому тексту');
  });
  test('TC416 и TC418: в списке стоит то издание, которое открывается', () => {
    expect(REFS.cbrsettle.url).not.toContain('comment_20210111');
    expect(REFS.cbrsettle.title).not.toContain('Комментарий');
    expect(REFS.mikic2007).toMatchObject({ year: 2009, where: 'Bangkok: United Nations ESCAP, ST/ESCAP/2559' });
  });
});
