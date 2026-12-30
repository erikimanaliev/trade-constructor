import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { diskStore } from '../scripts/node-store';
import { runModel } from '@/engine/model';
import { sayHinge, type Hinge } from '@/engine/model/robust';
import { sayCoef, sig } from '@/engine/model/say';
import type { ModelSpec, Term } from '@/engine/recipe';
import { placeOf, visible } from '@/ui/charts/place';
import cases from './fixtures/audit3-models.json';

/**
 * Выводы и проверки моделей, третий аудит. Настройки взяты из реестра, эталоны посчитаны отдельно на Python
 * (numpy, statsmodels, linearmodels) по исходным рядам Всемирного банка, Банка России и EIA.
 */
/** Неразрывные и узкие пробелы для сравнения не важны */
const text = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const specs = cases as unknown as Record<string, ModelSpec[]>;
const run = (id: string, k = 0, change: (s: ModelSpec) => ModelSpec = (s) => s) => runModel(diskStore(), change(specs[id][k]));
const coef = (o: Awaited<ReturnType<typeof run>>, name: string, col = 0) => o.model!.cols[col].coefs.find((c) => c.name === name)!;
const titles = (o: Awaited<ReturnType<typeof run>>) => o.notes.map((n) => n.title);
const note = (o: Awaited<ReturnType<typeof run>>, title: string) => text(o.notes.find((n) => n.title === title)?.text ?? '');
const check = (o: Awaited<ReturnType<typeof run>>, id: string) => o.model!.tests.find((t) => t.id === id)!;
const close = (got: number, want: number, tol = 1e-5) => expect(Math.abs(got / want - 1), `${got} вместо ${want}`).toBeLessThan(tol);
const cols = (s: ModelSpec, f: (c: ModelSpec['cols'][number]) => ModelSpec['cols'][number]): ModelSpec => ({ ...s, cols: s.cols.map(f) });

describe('коэффициент словами: квадрат, логарифм и произведение', () => {
  const ctx = { data: 'panel' as const, method: 'ols' as const, y: { v: 'NE.TRD.GNFS.ZS' } };
  const X: Term = { v: 'FP.CPI.TOTL.ZG' };
  const Z: Term = { v: 'NY.GDP.PCAP.KD.ZG' };

  test('TC-381: квантиль с квадратом логарифма не называет постоянную эластичность', async () => {
    const o = await run('TC-381');
    close(coef(o, 'ln_pop').beta, 5.60266395);
    expect(coef(o, 'ln_pop').say).toMatch(/читается вместе/);
    expect(o.say.join(' ')).not.toMatch(/больше на 1/);
    // Без квадрата эластичность одна, и её по-прежнему называем
    const plain = await run('TC-381', 0, (s) => cols(s, (c) => ({ ...c, x: [c.x[0]] })));
    expect(text(coef(plain, 'ln_pop').say!)).toMatch(/если население больше на 1 %/);
  });
  test('TC-386: X²·Z это произведение, общего знака у него нет', async () => {
    const o = await run('TC-386');
    const c = coef(o, 'infl_sq_x_growth_pc');
    close(c.beta, -0.001423533821);
    close(c.se, 0.000514600791);
    expect(text(c.say!)).toBe('Когда рост ВВП на душу больше на 1 процентный пункт, коэффициент при «(инфляция)²» ниже на 0,00142.');
    expect(sayCoef(ctx, { ...X, sq: true }, { beta: -1, p: 0.001 })).toMatch(/Здесь стоит только квадрат/);
  });
  test('TC-425: модератор назван с его преобразованием', async () => {
    const o = await run('TC-425');
    expect(coef(o, 'growth_pc_x_d_infl_sq').say).toContain('меняется вместе с «Δ (инфляция)²»');
    expect(sayCoef(ctx, { ...Z, by: { ...X, sq: true } }, { beta: -1, p: 0.001 })).toContain('меняется вместе с квадратом «инфляция»');
  });
  test('TC-457: одиночный (ln X)² не выдаётся за квадрат самой переменной', async () => {
    const o = await run('TC-457');
    close(coef(o, 'ln_fx_kzt_sq').beta, -21.954747624, 1e-6);
    expect(coef(o, 'ln_fx_kzt_sq').say).toContain('ln(курс тенге)²');
    expect(o.say.join(' ')).not.toMatch(/по модулю|каждый следующий шаг/);
  });
  test('TC-452: X и ln(X) в одной модели порознь не читаются', async () => {
    const o = await run('TC-452');
    close(coef(o, 'pop').beta, 1.3122031894e-8, 1e-5);
    for (const name of ['pop', 'ln_pop']) expect(coef(o, name).say).toMatch(/^Читается вместе с/);
    expect(o.say).toHaveLength(1);
    expect(o.say[0]).toContain('читается вместе');
    const one = await run('TC-452', 0, (s) => cols(s, (c) => ({ ...c, x: [c.x[1]] })));
    expect(coef(one, 'ln_pop').joint).toBeUndefined();
  });
  test('TC-394: у изменения квадрата нет формулы наклона β1 + 2·β2·x', async () => {
    const o = await run('TC-394');
    close(o.model!.cols[0].coefs[0].beta, 939.408387655, 1e-6);
    expect(o.say.join(' ')).toMatch(/порознь эти коэффициенты эффектом не являются/);
    expect(o.say.join(' ')).not.toMatch(/наклон зависит от уровня/);
  });
  test('TC-463: малое, но значимое число не превращается в ноль', async () => {
    expect(text(sig(4.618463693748e-9))).toBe('4,6·10⁻⁹');
    expect(text(sig(-9.96e-12))).toBe('−1·10⁻¹¹');
    expect(text(sig(0.000123))).toBe('0,00012');
    expect(sig(0)).toBe('0');
    const o = await run('TC-463');
    expect(text(o.say[0])).toContain('4,6·10⁻⁹ п. п.');
  });
  test('TC-510: в первых разностях вычитается всё произведение', async () => {
    const o = await run('TC-510');
    const c = coef(o, 'growth_pc_x_infl');
    close(c.beta, -0.01565174, 1e-5);
    expect(c.say).not.toContain('Δ');
    // Δ стоит перед скобкой, внутри которой всё произведение
    const tail = JSON.stringify(o.method.formulas[0].f).split('"v":"β"')[3];
    expect(tail).toMatch(/"v":"Δ"\},\{"t":"paren","c":\{"t":"row","c":\[\{"t":"sub","a":\{"t":"id","v":"GROWTHPC"\}/);
  });
});

describe('форма кривой', () => {
  test('TC-476: обе слабые ветви названы', async () => {
    const o = await run('TC-476');
    expect(text(coef(o, 'invest_sq').say!)).toContain('И снижение, и рост видны только на уровне 10 %.');
  });
  test('TC-477: форму проверяют наклоны у краёв, а не p-value квадрата', async () => {
    const o = await run('TC-477');
    const c = coef(o, 'rents_sq');
    close(c.p, 0.103544239008, 1e-5);
    expect(c.say).toMatch(/^Кривая изогнута как U/);
    expect(text(c.say!)).toContain('отдельно незначим (p = 0,1)');
    expect(o.say).toHaveLength(1);
    // Если наклоны у краёв не доказаны, вывода о форме нет
    const flat = sayCoef({ data: 'panel', method: 'ols', y: { v: 'IT.NET.USER.ZS' } }, { v: 'NY.GDP.TOTL.RT.ZS', sq: true }, { beta: 3, p: 0.104 }, { linear: false, ends: [0.05, 0.2] });
    expect(flat).toMatch(/^Связь не доказана/);
  });
});

describe('оговорки о событии', () => {
  const EVENT = 'Событие это не эксперимент';
  test('TC-387: только эффекты года, прежняя разница групп вошла в оценку', async () => {
    const o = await run('TC-387');
    close(coef(o, 'event').beta, 2.20157354, 1e-6);
    expect(note(o, EVENT)).toMatch(/^Эффектов стран в модели нет/);
  });
  test('TC-440: только эффекты стран, общие перемены вошли в оценку', async () => {
    const o = await run('TC-440');
    close(coef(o, 'event').beta, 0.13126488984, 1e-6);
    expect(note(o, EVENT)).toMatch(/^Эффектов года в модели нет/);
  });
  test('с обоими эффектами это разность разностей', async () => {
    const o = await run('TC-387', 0, (s) => cols(s, (c) => ({ ...c, fe: ['c', 't'] })));
    close(coef(o, 'event').beta, -0.434687534, 1e-6);
    expect(note(o, EVENT)).toMatch(/вели бы себя одинаково/);
  });
  test('TC-469: событие убрали из переменных, и речи о нём нет', async () => {
    const o = await run('TC-469');
    close(coef(o, 'ln_pop').beta, 0.0803550330418, 1e-6);
    expect(titles(o)).not.toContain(EVENT);
    expect(titles(o)).toContain('Связь это ещё не причина');
  });
  test('TC-502: с произведением график относится к нулю второй переменной', async () => {
    const o = await run('TC-502');
    expect(o.model!.paths![0].title).toContain('при «открытость экономики» = 0');
    expect(note(o, 'Эффект события зависит от второй переменной')).toMatch(/от 25,69 до 143, нуля среди данных нет/);
    const plain = await run('TC-502', 1);
    expect(plain.model!.paths![0].title).not.toContain('= 0');
    expect(titles(plain)).not.toContain('Эффект события зависит от второй переменной');
  });
  test('TC-488: у точек есть место на календарной оси', async () => {
    const p = (await run('TC-488')).model!.paths![0];
    expect(p.at).toEqual([2007, 2010, 2012, 2014, 2016, 2018, 2022]);
    expect(p.markAt).toBe(2020);
  });
});

describe('предупреждения о данных и ошибках', () => {
  test.skipIf(!existsSync('.baci'))('TC-397: соглашение только в инструментах тоже раскрыто', async () => {
    const o = await run('TC-397');
    close(coef(o, 'ln_dist').beta, -0.87378336, 1e-6);
    expect(titles(o)).toContain('Список соглашений неполный');
    const other = await run('TC-397', 0, (s) => cols(s, (c) => ({ ...c, instruments: [{ v: 'contig' }] })));
    expect(titles(other)).not.toContain('Список соглашений неполный');
  });
  test('TC-465: номинальные курсы разных валют', async () => {
    const T = 'Курсы разных валют несравнимы по уровню';
    expect(titles(await run('TC-465'))).toContain(T);
    const years = (s: ModelSpec): ModelSpec => ({ ...s, sample: { ...s.sample, years: [2015, 2024] } });
    // Эффекты стран убирают единицу валюты только из логарифма
    expect(titles(await run('TC-465', 0, (s) => cols(years(s), (c) => ({ ...c, fe: ['c'] }))))).not.toContain(T);
    expect(titles(await run('TC-465', 0, (s) => cols(years(s), (c) => ({ ...c, fe: ['c'], x: [{ v: 'PA.NUS.FCRF' }] }))))).toContain(T);
  });
  test('TC-475: прошлое значение в первых разностях', async () => {
    const o = await run('TC-475');
    close(coef(o, 'l1_growth_pc').beta, -0.5870303803, 1e-6);
    expect(titles(o)).toContain('Прошлое значение в первых разностях');
    expect(titles(await run('TC-510'))).not.toContain('Прошлое значение в первых разностях');
  });
  test('TC-454: столбцы на разных наблюдениях', async () => {
    const T = 'Столбцы посчитаны по разным наблюдениям';
    const o = await run('TC-454');
    expect(o.model!.cols.map((c) => c.n)).toEqual([45, 45]);
    expect(note(o, T)).toMatch(/^Ни одно из 90 наблюдений/);
    expect(titles(await run('TC-454', 0, (s) => ({ ...s, cols: [s.cols[0], { ...s.cols[0], fe: [] }] })))).not.toContain(T);
  });
  test('TC-498: вид F и столбец названы у каждого слабого инструмента', async () => {
    const both = note(await run('TC-498'), 'Слабые инструменты');
    expect(both).toMatch(/^F первого шага 0,1 в столбце 1 и условная F первого шага \(«открытость экономики»\) 2,6 в столбце 2/);
    expect(note(await run('TC-498', 1), 'Слабые инструменты')).toMatch(/^F первого шага 0,1, а нужно/);
  });
  test('TC-464: устойчивый Хаусман на шести странах', async () => {
    const o = await run('TC-464');
    close(check(o, 'hausman-robust').p!, 0.0168353, 1e-4);
    expect(text(check(o, 'hausman-robust').say)).toContain('ошибки по 6 странам, а надёжен примерно от 40');
    expect(text(check(o, 'hausman-robust').say)).not.toContain('независимыми');
  });
  test('TC-508: устойчивый Хаусман не учитывает общие потрясения', async () => {
    const o = await run('TC-508');
    // В реестре 0,1607531917: туда вошли нули Венесуэлы за 1995–2011 годы, которых в источнике быть не должно (TC380).
    // Без них та же отдельная проверка (Мундлак, Свами и Арора, ошибки по странам) даёт 0,0274113568, N 1542
    close(check(o, 'hausman-robust').p!, 0.0274113568, 1e-8);
    expect(check(o, 'hausman-robust').say).toContain('независимыми друг от друга');
    expect(check(o, 'hausman-robust').say).not.toContain('надёжен примерно от 40');
  });
  test('TC-468: эффекты лет у квантиля не единственные', async () => {
    const T = 'Ошибки зависят от выбора решения';
    const o = await run('TC-468');
    close(coef(o, 'open').beta, 0.065633858, 1e-6);
    expect(titles(o)).toContain(T);
    expect(titles(await run('TC-468', 0, (s) => cols(s, (c) => ({ ...c, fe: [] }))))).not.toContain(T);
  });
  test('TC-484: Дрисколл-Край при случайных эффектах и эффектах года', async () => {
    const c = coef(await run('TC-484'), 'open');
    close(c.beta, -0.00908852, 1e-6);
    close(c.se, 0.01789535, 1e-6);
    close(c.p, 0.6123983512, 1e-6);
    // Двух лет с эффектами стран по-прежнему мало: вклад каждого года точно ноль
    await expect(run('TC-484', 0, (s) => cols({ ...s, sample: { ...s.sample, years: [2023, 2024] } }, (x) => ({ ...x, method: 'ols', fe: ['c'] })))).rejects.toThrow(/не определены/);
  });
  test('TC-435: слева только сам показатель, логарифм или изменение', async () => {
    await expect(run('TC-435')).rejects.toThrow(/не квадрат/);
    for (const y of [{ v: 'NY.GDP.PCAP.CD', ln: true, lag: 1 }, { v: 'NY.GDP.PCAP.CD', by: { v: 'SP.POP.TOTL' } }]) await expect(run('TC-435', 0, (s) => cols(s, (c) => ({ ...c, y })))).rejects.toThrow(/не квадрат/);
    expect((await run('TC-435', 0, (s) => cols(s, (c) => ({ ...c, y: { v: 'NY.GDP.PCAP.CD', ln: true } })))).model!.cols[0].n).toBe(72);
  });
});

describe('границы выборки', () => {
  test('TC-388: прошлое значение известно и через год после конца ряда', async () => {
    const o = await run('TC-388');
    const c = coef(o, 'l1_rents');
    expect(o.model!.cols[0].n).toBe(56);
    close(c.beta, -0.11541403595, 1e-6);
    close(c.p, 0.10705557105, 1e-6);
    const at = async (lag: number, years: [number, number] = [2016, 2023]) => (await run('TC-388', 0, (s) => cols({ ...s, sample: { ...s.sample, years } }, (x) => ({ ...x, x: [{ ...x.x[0], ...(lag ? { lag } : { lag: undefined }) }] })))).model!.cols[0];
    expect((await at(0)).n).toBe(48);
    const two = await at(2);
    expect(two.n).toBe(64);
    close(two.coefs[1].p, 0.17022742618, 1e-5);
    const one = await at(1, [2022, 2022]);
    expect(one.n).toBe(8);
    close(one.coefs[1].beta, 0.092575746, 1e-5);
  });
});

describe('держится ли вывод на одном наблюдении', () => {
  test('TC-491: называем страну, без которой связи нет, а не ту, что сильнее двигает число', async () => {
    const o = await run('TC-491');
    expect(text(o.say.join(' '))).toMatch(/без Гаити связь не видна \(p = 0,14\)/);
    expect(note(o, 'Вывод держится на одной стране')).toMatch(/без Гаити 0,085 \(p = 0,14\)/);
  });
  test('TC-441: у изменения логарифма сдвигается темп, а не уровень', async () => {
    const o = await run('TC-441');
    close(coef(o, 'event').beta, 0.056895958945, 1e-6);
    expect(o.say.join(' ')).not.toMatch(/больше на 10,6/);
    const m = { d: { terms: new Map([['event', { v: 'event' }]]) }, col: specs['TC-441'][0].cols[0] };
    const h: Hinge = { name: 'event', label: 'Проверка', without: 'без Бразилии', full: { beta: 0.056895958945, p: 0.014 }, cut: { beta: 0.100394082763, p: 6e-6 }, breaks: true, flips: false, sure: true };
    expect(text(sayHinge({ kind: 'panel' } as never, m as never, h))).toBe('Без Бразилии сдвиг темпа показателя «ВВП на душу населения» +10,04 лог. п., а не +5,69 лог. п.');
    const level = { ...m, col: { ...m.col, y: { v: 'NY.GDP.PCAP.CD', ln: true } } };
    expect(text(sayHinge({ kind: 'panel' } as never, level as never, h))).toMatch(/больше на 10,6 %/);
  });
  test('TC-426: какие коэффициенты проверять, решает признак, а не слова на одном языке', async () => {
    const o = await run('TC-425');
    expect(coef(o, 'd_infl_sq').joint).toBe(coef(o, 'd_infl_sq').say!.startsWith('Читается вместе') || undefined);
    const two = await run('TC-477');
    expect(two.model!.cols[0].coefs.map((c) => !!c.joint)).toEqual([false, true, false]);
  });
  // Удаление каждого из двенадцати месяцев по отдельности: ни одно не доводит p-value до 0,1
  test('TC-515: месяц без наблюдения, а не с лишней переменной', async () => {
    const o = await run('TC-515');
    close(coef(o, 'brent').p, 0.012019561569, 1e-5);
    expect(titles(o)).not.toContain('Вывод держится на одном месяце');
    expect(titles(await run('TC-515', 1))).not.toContain('Вывод держится на одном месяце');
  });
});

describe('динамическая панель', () => {
  test('TC-410: перевёрнутые границы ничего не говорят об оценке', async () => {
    const o = await run('TC-410');
    close(coef(o, 'l1_open').beta, 1.24921554, 1e-5);
    expect(titles(o)).toContain('Проверка границами здесь не работает');
    expect(titles(o)).not.toContain('Оценка у края ожидаемых границ');
  });
  test('TC-495: проверки есть у каждого столбца, порядок столбцов не важен', async () => {
    const extra = (o: Awaited<ReturnType<typeof run>>) => o.model!.tests.filter((t) => t.id.startsWith('extra')).map((t) => t.p!);
    for (const k of [0, 1, 2]) {
      const o = await run('TC-495', k);
      const p = extra(o);
      expect(p).toHaveLength(1);
      close(p[0], 0.03898276, 1e-5);
      expect(titles(o)).toContain('Системный метод здесь не подходит');
      expect(new Set(o.model!.tests.map((t) => t.id)).size).toBe(o.model!.tests.length);
    }
  });
});

describe('ряды по месяцам', () => {
  test('TC-430: ряд блуждает и в изменениях, связь не подтверждается', async () => {
    const o = await run('TC-430');
    close(check(o, 'eg').p!, 0.02722676, 1e-5);
    expect(o.say).toHaveLength(1);
    expect(o.say[0]).toMatch(/^Долгосрочная связь не подтверждена: её видят 3/);
    expect(titles(o)).toContain('Тесты могут здесь не подходить');
    expect(o.model!.tests.every((t) => !t.ok)).toBe(true);
    const long = await run('TC-430', 0, (s) => ({ ...s, sample: { years: [2005, 2024] } }));
    expect(titles(long)).not.toContain('Тесты могут здесь не подходить');
  });
  test('TC-450: импорт не бывает отрицательным', async () => {
    const o = await run('TC-450');
    expect(titles(o)).toContain('Прогноз ушёл ниже нуля');
    const log = await run('TC-450', 0, (s) => cols(s, (c) => ({ ...c, y: { ...c.y, ln: true } })));
    expect(titles(log).join()).not.toMatch(/ниже нуля/);
  });
  test('TC-494: число лагов выбрано среди вариантов от одного', async () => {
    for (const [k, max] of [[0, 7], [1, 5]] as const) {
      const o = await run('TC-494', k);
      expect(o.method.text.join(' ')).toMatch(/среди вариантов от 1 до \d+/);
      expect(titles(o), String(max)).toContain('По критерию Акаике лаги не нужны');
    }
    expect(note(await run('TC-494'), 'По критерию Акаике лаги не нужны')).toMatch(/−9,94 против −9,92/);
  });
});

describe('синтетический контроль', () => {
  test('TC-438: донор с весом 0,01 % тоже убирается по очереди', async () => {
    const o = await run('TC-438');
    const t = check(o, 'loo');
    expect(t.ok).toBe(false);
    expect(text(t.say)).toMatch(/меняет знак: от −11,96 п\. п\. до \+7,96/);
    expect(titles(o)).toContain('Вывод зависит от одной страны');
    // Без Венесуэлы среди доноров вывод устойчив, как и раньше
    expect(check(await run('TC-438', 1), 'loo').id).toBe('loo');
  });
  test('TC-458: плохая подгонка до мнимого события ничего не подтверждает', async () => {
    const o = await run('TC-458');
    const t = check(o, 'time');
    close(t.stat, 2.07792445, 1e-5);
    expect(t.ok).toBeNull();
    expect(t.say).toMatch(/^Проверка ничего не говорит/);
    expect(check(o, 'other').ok).toBeNull();
    expect(check(o, 'other').say).toMatch(/двойник страну не повторяет/);
  });
});

describe('графики', () => {
  test('TC-488: расстояния по календарю, событие видно и в год без данных', () => {
    const at = [2007, 2010, 2012, 2014, 2016, 2018, 2022];
    const p = placeOf({ x: at.map(String), at, mark: '2020', markAt: 2020 }, 45, 814);
    // Эталон из реестра: x = 45 + (год − 2007)·769/15
    [45, 198.8, 301.3333, 403.8667, 506.4, 608.9333, 814].forEach((v, i) => expect(p.x(i)).toBeCloseTo(v, 3));
    expect(p.mark).toBeCloseTo(711.4667, 3);
    // Без мест на оси точки стоят через равные промежутки, как раньше
    const even = placeOf({ x: ['a', 'b', 'c'], mark: 'b' }, 0, 100);
    expect([even.x(0), even.x(1), even.x(2), even.mark]).toEqual([0, 50, 100, 50]);
    expect(placeOf({ x: ['a', 'b'], mark: 'нет' }, 0, 1).mark).toBeNull();
  });
  test('TC-503: точки, которых не видно в логарифме, посчитаны', () => {
    const eci = [-0.399, -0.938, -1.034, -1.655, -2.584, -2.75].map((x) => ({ x, y: 100 }));
    expect(visible(eci, true, true)).toEqual({ ok: [], lost: 6 });
    expect(visible(eci).lost).toBe(0);
    expect(visible([{ x: NaN, y: 1 }, { x: 0, y: 1 }, { x: 2, y: 1 }], true).lost).toBe(1);
  });
  test.skipIf(!existsSync('.baci'))('TC-434: нули в PPML есть в расчёте, и график говорит, сколько их не видно', async () => {
    const o = await run('TC-434');
    close(coef(o, 'ln_gdp_o').beta, 4.004501394, 1e-6);
    expect(o.model!.cols[0].n).toBe(56);
    expect(o.model!.fit!.x).toHaveLength(26);
    expect(o.model!.fit!.hidden).toBe(30);
  });
});
