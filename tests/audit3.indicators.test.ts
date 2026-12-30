import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { diskStore } from '../scripts/node-store';
import { toPlain } from '@/engine/formula';
import type { ModelSpec, Recipe } from '@/engine/recipe';
import { runRecipe } from '@/engine/run';
import { ScatterChart } from '@/ui/charts/Scatter';
import { ResultChart } from '@/ui/ResultChart';
import { kindOf, kindsOf } from '@/ui/view';
import cases from './fixtures/audit3-indicators.json';

// Браузера в тесте нет: ширину графика и надписей задаём сами, остальное рисуют настоящие компоненты сайта
vi.mock('@/ui/hooks', async (real) => ({ ...(await real<object>()), useWidth: () => [{ current: null }, 900] }));
vi.stubGlobal('document', { fonts: { status: 'loaded', ready: Promise.resolve() }, createElement: () => ({ getContext: () => ({ font: '', measureText: (s: string) => ({ width: s.length * 7 }) }) }) });

/**
 * Показатели, предупреждения и графики, третий аудит. Настройки взяты из реестра, эталоны посчитаны отдельно
 * по исходным файлам BACI, UN Comtrade и EIA, а не по коду сайта.
 */
const all = cases as unknown as Record<string, Recipe[]>;
const clean = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const store = diskStore();
type Of<M> = Extract<Recipe, { mode: M }>;
const get = (id: string, k = 0): Recipe => {
  const r = all[id][k];
  return 'mode' in r ? r : ({ v: 1, view: {}, mode: 'model', model: r as unknown as ModelSpec } as Recipe);
};
const sheet = (id: string, change: (s: Of<'formula'>['sheet']) => Partial<Of<'formula'>['sheet']>, k = 0): Recipe => {
  const r = get(id, k) as Of<'formula'>;
  return { ...r, sheet: { ...r.sheet, ...change(r.sheet) } };
};
const params = (id: string, p: Partial<Of<'indicator'>['p']>, k = 0): Recipe => {
  const r = get(id, k) as Of<'indicator'>;
  return { ...r, p: { ...r.p, ...p } };
};
const run = async (r: Recipe) => {
  const { outcome: o } = await runRecipe(store, r);
  const w = o.table?.axis.labels.length ?? 0;
  return {
    o,
    say: clean(o.say.join('\n')),
    note: (title: string) => clean(o.notes.filter((n) => n.title.includes(title)).map((n) => n.text).join('\n')),
    row: (label: string) => { const i = o.table!.rows.findIndex((x) => x.label === label); return Array.from(o.table!.y.subarray(i * w, (i + 1) * w)); },
    formula: () => clean(toPlain(o.method.formulas[0].f)),
    where: () => clean(o.method.where.map((x) => x.join(': ')).join('\n')),
  };
};
const of = (id: string, k = 0) => run(get(id, k));

describe('расчёт показателя', () => {
  // Σ X(ЕАЭС→СНГ вне ЕАЭС) / Σ X(ЕАЭС→вне ЕАЭС) к доле того же рынка в мировом импорте без ЕАЭС, суммы по строкам BACI
  test('TC419: у союза внутренняя торговля убрана из обеих долей', async () => {
    const [now, old] = await Promise.all([of('TC-419'), of('TC-419', 1)]);
    expect(now.row('ЕАЭС')[0]).toBeCloseTo(10.708345987, 5);
    expect(old.row('Евросоюз (27)')[0]).toBeCloseTo(1.987901165, 5);
    // Отдельная страна и вариант WITS не меняются
    expect(now.row('Россия')[0]).toBeCloseTo(15.1220997, 5);
    const wits = await run(params('TC-419', { variant: 'wits' }));
    expect(wits.row('ЕАЭС')[0]).toBeCloseTo(6.949883368, 5);
    expect(now.note('Торговля участников')).toBe('');
    expect(wits.note('Торговля участников')).not.toBe('');
  });
  // Экспорт ЕАЭС в Алжир по HS 8526: 255 199,568 тыс. $ в 2021, дальше у сообщивших стран записей нет
  test('TC443: сумма по товарам равна итогу и в годы, когда у части стран нет строки', async () => {
    const [parts, total] = await Promise.all([of('TC-443'), of('TC-443', 1)]);
    expect(parts.row('Всего').map((v) => Math.round(v))).toEqual([255200, 0, 0, 0]);
    expect(parts.row('Всего')).toEqual(total.row('Всего'));
    expect(parts.say).toContain('Годы нельзя сравнивать');
  });
  // BACI: Армения 34 595,166 + Беларусь 150 600,943 + Кыргызстан 1 249 663,326 + Россия 9 545 229,954
  test('TC405: повтор союза в ссылке не обнуляет поток', async () => {
    expect((await of('TC-405')).row('Казахстан')[0]).toBeCloseTo(10980089.389, 0);
  });
  test('TC391: без цены в первом году индекс не равен 100', async () => {
    expect((await of('TC-391')).row('Узбекистан')).toEqual([NaN, NaN]);
  });
  test('TC449: перепутанные стоимость и вес не считаются', async () => {
    const good = (s: Of<'formula'>['sheet']) => ({ ...s.blocks[0], id: 'B', weighed: undefined, weight: true }) as (typeof s.blocks)[number];
    const with2 = (expr: string) => run(sheet('TC-449', (s) => ({ blocks: [s.blocks[0], good(s)], expr })));
    for (const e of ['ФИШЕР(A;A)', 'ФИШЕР(B;A)', 'ФИЗОБЪЁМ(A;A)', 'СОПОСТ(A;A)', 'ФИШЕР(B;B)']) await expect(with2(e), e).rejects.toThrow(/первым идёт блок со стоимостью/);
    // Правильный порядок: индекс Фишера по строкам BACI 109,8246207598
    expect((await with2('ФИШЕР(A;B)')).row('Казахстан')[1]).toBeCloseTo(109.82462, 4);
  });
});

describe('ответ говорит то, что есть в данных', () => {
  // UN Comtrade: Таджикистан 927 500 $, Молдова 308 $
  test('TC390: отчёт на 308 $ это отчёт', async () => {
    const { say } = await of('TC-390');
    expect(say).toContain('отчёты есть у обеих сторон');
    expect(say).toContain('928 тыс. $');
    expect(say).toContain('меньше чем на 500 $');
    expect(say).not.toMatch(/Нет ни одного года|Infinity|∞/);
  });
  test('TC402: ни одного нового товара это ответ, а не пропуск данных', async () => {
    const { say, note } = await of('TC-402');
    expect(say).toContain('Появилось: ничего');
    expect(note('Посчитать не удалось')).toBe('');
  });
  // Приросты за общие 2022–2024: Лесото 0,283558, Мадагаскар 0,176077, Греция 0,133181, Сьерра-Леоне 0,121785
  test('TC424: индекс сложности сравнивают за общий отрезок', async () => {
    const [all4, common] = await Promise.all([of('TC-424'), of('TC-424', 1)]);
    expect(all4.say).toMatch(/Сильнее всех индекс вырос у Лесото/);
    expect(all4.say).toMatch(/Меньше всех вырос у Сьерра-Леоне/);
    expect(all4.say).toBe(common.say);
    const [a, , b] = common.row('Лесото');
    expect(b - a).toBeCloseTo(0.283558, 5);
  });
  // BACI: Германия в Армению 0 → 122,629 тыс. $, остальные продавцы вывозили весь набор
  test('TC451: рост с нуля это рост', async () => {
    const { say, row } = await of('TC-451');
    expect(row('Германия')).toEqual([0, 1]);
    expect(say).not.toContain('Ни у кого');
    expect(say).toContain('С нуля ширина выросла у Германии: до 100 %');
  });
  // Россия и ещё две страны: 48,27 % веса в 2021 году, но только 6,35 % стоимости
  test('TC455: сравнимость ряда в тоннах считается по тоннам', async () => {
    const { say, row } = await of('TC-455');
    expect(row('Беларусь')[0]).toBeCloseTo(3747.136, 2);
    expect(say).toContain('Годы нельзя сравнивать');
    expect(say).not.toContain('снижение на');
    // В долларах потеря 6,35 %, это меньше порога в 10 %: тот же ряд в деньгах сравнивать можно
    expect((await run(params('TC-455', { variant: 'usd' }))).say).not.toContain('Годы нельзя сравнивать');
  });
  // Из мировой торговли с Казахстаном и Беларусью исключена Беларусь: пара «Беларусь и Россия» к итогу не относится
  test('TC407: исключённый покупатель не превращается в исключённого продавца', async () => {
    const kaz = await of('TC-407');
    expect(kaz.say).toContain('рост на 46 %');
    expect(kaz.say).not.toContain('Беларуси с Россией');
    const blr = await run(sheet('TC-407', (s) => ({ blocks: s.blocks.map((b) => ({ ...b, partners: ['BLR', 'RUS'], exceptPartners: ['RUS'] }) as typeof b) })));
    expect(blr.say).toContain('Годы нельзя сравнивать');
    expect(blr.say).not.toMatch(/снижение в 2,3 раза/);
  });
});

describe('предупреждения', () => {
  test('TC395: разбивки по партнёрам нет, и об этом сказано', async () => {
    expect((await of('TC-395')).note('Сравнимость лет не проверена')).toContain('Кюрасао');
    // Казахстан отчитывался, проверка прошла: лишнего предупреждения нет
    expect((await run(params('TC-395', { countries: ['KAZ'], products: ['7403'] }))).note('Сравнимость лет не проверена')).toBe('');
  });
  test('TC396: у столбца с неполным прямым потоком указан его период', async () => {
    const { o } = await of('TC-396');
    const col = o.columns!.cols.find((c) => c.label.startsWith('Прямой вывоз'))!;
    expect(clean(col.label)).toContain('2021 минус 2020');
    expect(clean(col.what!)).toContain('За остальные годы прямой поток неизвестен');
  });
  // UN Comtrade: Кыргызстан сообщил о 123 млн $, Китай о 2 804 млн $, разница в 22,8 раза
  test('TC398: расхождение отчётов видно в обе стороны', async () => {
    const text = (await of('TC-398')).note('источники расходятся');
    expect(text).toContain('123 млн $ по отчёту Кыргызстана');
  });
  test('TC406: совет о цене не пропадает из-за промежуточной формулы', async () => {
    const { note, row } = await of('TC-406');
    expect(note('Цена может быть завышена')).toContain('В блоке A');
    expect(row('Армения')[0]).toBeCloseTo(93.0943804, 5);
  });
  test('TC408: опустевшие коды ищут среди выбранных товаров', async () => {
    expect((await of('TC-408')).note('Часть кодов вышла')).toBe('');
    expect((await run(params('TC-408', { products: [] }))).note('Часть кодов вышла')).toContain('60 кодов');
  });
  // BACI: импорт Антигуа и Барбуды в HS12 упал на 27,4 %, в HS92 вырос на 3,2 %
  test('TC442: направление ошибки роста не обещано', async () => {
    const text = (await of('TC-442')).note('старых кодах');
    expect(text).toContain('может быть и завышен, и занижен');
  });
  // Таджикистан отчитался за 2022 и 2023 годы: 37 450 и 37 963 записи в UN Comtrade
  test('TC453: у каждого партнёра свои годы пропуска', async () => {
    const text = (await of('TC-453')).note('Итог неполный');
    expect(text).toContain('с Россией и с Туркменистаном за 2022–2024 годы, с Таджикистаном за 2024 год');
  });
  test('TC459: округление до тысячи долларов не расхождение', async () => {
    // Обе версии BACI: 4,474 тыс. $
    expect((await of('TC-459')).note('версии кодов')).toBe('');
    // Кыргызстан в Шри-Ланку: в обеих версиях 0,149 тыс. $
    expect((await run(params('TC-459', { countries: ['KGZ'], partners: ['LKA'] }))).note('версии кодов')).toBe('');
    // Настоящее расхождение остаётся: Казахстан и Италия, 5,04 и 18,1 млрд $
    expect((await run(params('TC-459', { partners: ['ITA'] }))).note('версии кодов')).toContain('18,1 млрд $');
  });
  test('TC460: экспорт и импорт с одной страной не два партнёра', async () => {
    const text = (await of('TC-460')).note('версии кодов');
    expect(text).toContain('Турции');
    expect(text).toContain('в 1 потоке');
    expect(text).not.toContain('у 1 партнёра');
  });
});

describe('формула под расчёт', () => {
  test('TC461: у правила Еврокомиссии своя формула', async () => {
    const [ec, share] = await Promise.all([of('TC-461'), of('TC-461', 1)]);
    expect(ec.formula()).toMatch(/HHI.*4 000.*M.*X/);
    expect(ec.where()).toContain('собственный вывоз товара');
    expect(share.formula()).not.toContain('4 000');
  });
  test('TC474: поправка на размер есть в формуле', async () => {
    const f = await of('TC-474');
    expect(f.formula()).toContain('T_w');
    expect(f.formula()).not.toContain('· 100');
    expect((await run(params('TC-474', { variant: 'share' }))).formula()).toContain('100');
  });
  test('TC482: вес покупателя считается по вывозу партнёра', async () => {
    const f = await of('TC-482');
    expect(f.formula()).toMatch(/X_ji.*X_j/);
    expect(f.where()).toContain('как покупателя');
    expect((await run(params('TC-482', { flow: 'x' }))).where()).toContain('как продавца');
  });
  // EIA: апрель 2020 года 18,38 $ за баррель. На графике среднее остальных 59 месяцев, 70,597
  test('TC400: очищенный ряд назван очищенным', async () => {
    const { o } = await of('TC-400');
    const p = o.model!.paths![0];
    expect(clean(p.title)).toContain('без влияния отдельных месяцев');
    expect(o.method.text.map(clean).join(' ')).toContain('не равны исходным числам');
    expect(p.y[p.x.indexOf('2020-04')]).toBeCloseTo(70.5969491525, 6);
    const r = get('TC-400') as Of<'model'>;
    const raw = (await run({ ...r, model: { ...r.model, cols: r.model.cols.map((c) => ({ ...c, x: [] })) } })).o.model!.paths![0];
    expect(clean(raw.title)).not.toContain('без');
    expect(raw.y[raw.x.indexOf('2020-04')]).toBeCloseTo(18.38, 6);
  });
});

describe('график', () => {
  const draw = async (r: Recipe) => {
    const { o } = await run(r);
    return clean(renderToStaticMarkup(createElement(ResultChart, { out: o, view: r.view, kind: kindOf(o, r.view) } as never)));
  };
  test('TC382: независимые доли не складываются в сто процентов', async () => {
    const r = get('TC-382');
    const { o } = await run(r);
    const i = o.table!.rows.findIndex((x) => x.id === '86');
    expect(o.table!.y[(i + 1) * 3 - 1] * 100).toBeCloseTo(2.05804563, 6);
    expect(kindsOf(o)).not.toContain('share');
    expect(kindsOf(o)).not.toContain('area');
    // Сами стоимости складывать можно
    expect(kindsOf((await run(sheet('TC-382', () => ({ expr: 'A' })))).o)).toContain('share');
  });
  test('TC421: логарифмическая шкала не прячет отрицательные ряды', async () => {
    const svg = await draw(get('TC-421'));
    // Сами линии рисуются уже в браузере, в разметке видны ось и подписи рядов: −43,0597 % и −74,98398 % по WDI
    for (const s of ['−20', '−80', '−43,1 %', '−75 %']) expect(svg).toContain(s);
  });
  test('TC506: единица подписана на самой тепловой карте', async () => {
    expect(await draw(get('TC-506'))).toContain('Числа в клетках: млн $');
  });
  test('TC511: размер точки остаётся, когда точек больше 400', async () => {
    const { o } = await of('TC-511');
    const c = o.columns!;
    const [w, s] = [c.cols.length, c.scatter!];
    const at = (id: string) => c.cols.findIndex((q) => q.id === id);
    const axis = (id: string) => ({ label: c.cols[at(id)].label, unit: c.cols[at(id)].unit });
    const dots = c.rows.map((q, i) => ({ id: q.id, label: q.label, x: c.y[i * w + at(s.x)], y: c.y[i * w + at(s.y)], size: c.y[i * w + at(s.size!)] }));
    expect(dots.length).toBeGreaterThan(400);
    const svg = renderToStaticMarkup(createElement(ScatterChart, { title: '', dots, x: axis(s.x), y: axis(s.y), named: 0 } as never));
    const widths = new Set([...svg.matchAll(/stroke-opacity="0.35" stroke-width="(\d+)"/g)].map((m) => Number(m[1])));
    expect(widths.size).toBeGreaterThan(5);
    expect(Math.max(...widths)).toBeGreaterThan(3 * Math.min(...widths));
  });
});
