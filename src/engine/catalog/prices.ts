import { fmt, NBSP } from '../format';
import { eq, frac, id, num, op, paren, row, sub, sup, text } from '../formula';
import type { Params, Sheet } from '../recipe';
import { countryLabel } from '../refs';
import { about, ALL, BY, calc, flowOf, FLOWS, goods, LEVEL, mates, ONE_SHEET, PARTNERS, PRODUCTS, r, times, total, trade, v, whose, YEARS } from './build';
import { width, type Grid, type Val } from '../data/grid';
import { info, pct, warn } from './complex/common';
import { several } from './several';
import type { Control, Indicator } from './types';

const CUT: Control = { k: 'cut', step: 'calc', label: 'Отбросить скачки цены больше чем в … раз', min: 2, max: 20, hint: 'Товары, у которых цена за год изменилась сильнее, выпадают из расчёта за этот год. Обычно это ошибки веса или смена состава товара.' };
const cutOf = (p: Params) => p.cut ?? 5;
/** Стоимость и вес по товарам из шести знаков: из них получается цена. Стоимость только тех поставок, у которых вес известен. */
const pq = (p: Params, flow: 'x' | 'm', a: string, b: string): Sheet['blocks'] => [
  trade(a, { flow, by: 'product', level: 6, weighed: true, ...mates(p), ...goods(p) }),
  trade(b, { flow, by: 'product', level: 6, weight: true, ...mates(p), ...goods(p) }),
];
const flowXM = (p: Params): 'x' | 'm' => (p.flow === 'm' ? 'm' : 'x');
const UNIT_VALUES = 'Это не настоящая цена, а средняя стоимость килограмма. Если внутри кода сменился состав (дешёвые модели заменили на дорогие), индекс покажет «рост цен», хотя цены не менялись.';
const COVER = 'Вес есть только для стран СНГ и Китая, и не у всех поставок. Цена считается по тем поставкам, у которых он известен.';
/** Реальный объём: вся стоимость, делённая на индекс цен. Первый год равен 100 */
const volume = (p: Params) => `ИНДЕКС(V/ФИШЕР(W; Q; ${cutOf(p)}); ${p.years[0]})`;
const whole = (p: Params) => trade('V', { flow: flowXM(p), ...mates(p), ...goods(p) });
const controls: Indicator['controls'] = [ONE_SHEET('Страны', 11), FLOWS('x', 'm'), YEARS, PARTNERS, PRODUCTS, CUT];
const FISHER = eq(v('P', 't'), row(v('P', 't−1'), times, sup(paren(frac(total('k', v('p', 'kt'), v('q', 'k,t−1')), total('k', v('p', 'k,t−1'), v('q', 'k,t−1'))), times, frac(total('k', v('p', 'kt'), v('q', 'kt')), total('k', v('p', 'k,t−1'), v('q', 'kt')))), frac(num('1'), num('2')))));
const PQ: [string, string][] = [['p_kt', 'средняя стоимость килограмма товара k в году t'], ['q_kt', 'вес товара k в году t']];

/** Цены и физический объём: что выросло на самом деле. */
export const PRICE_INDICATORS: Indicator[] = [
  {
    id: 'unit-value',
    group: 'prices',
    name: 'Средняя цена (стоимость килограмма)',
    short: 'Сколько долларов в среднем стоит килограмм товара',
    aka: ['unit value', 'удельная стоимость', 'цена за тонну', 'цена импорта', 'цена экспорта'],
    what: 'Стоимость поставок, делённая на их вес. Поставки, у которых вес неизвестен, не участвуют.',
    when: 'Для отдельного товара из шести знаков это хорошая замена цены: её нет в таможенных данных.',
    limits: ['Для широких групп число почти ничего не говорит: килограмм телефонов и килограмм кабеля нельзя усреднять. Берите шесть знаков.', UNIT_VALUES],
    refs: ['silver2009', 'xpi2009'],
    formula: eq(v('p', 'k'), frac(v('V', 'k'), v('Q', 'k'))),
    where: [['V_k', 'стоимость поставок товара k, у которых известен вес'], ['Q_k', 'вес этих поставок']],
    controls: [ONE_SHEET('Страны', 11), FLOWS('x', 'm'), BY('Как показать', 'total', 'product'), LEVEL(6, 4, 2), YEARS, PARTNERS, PRODUCTS],
    defaults: { countries: ['RUS'], years: ALL, flow: 'x', by: 'total', level: 6, products: ['270900'] },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Средняя цена ${flowOf(p).g} ${whose(p)}${about(p)}`,
    sheet: (p) => ({
      countries: p.countries,
      years: p.years,
      blocks: [trade('V', { flow: flowXM(p), by: p.by, level: p.level, weighed: true, ...mates(p), ...goods(p) }), trade('Q', { flow: flowXM(p), by: p.by, level: p.level, weight: true, ...mates(p), ...goods(p) })],
      expr: 'V/Q',
    }),
  },
  {
    id: 'price-index',
    group: 'prices',
    name: 'Индекс цен (Фишер, Ласпейрес, Пааше)',
    short: 'Как изменились цены, если убрать изменение количества и состава товаров',
    aka: ['Fisher index', 'Laspeyres', 'Paasche', 'индекс средних цен', 'unit value index', 'дефлятор'],
    what: 'Цены каждого товара сравниваются с прошлым годом, а потом усредняются по весу товаров в торговле. Первый год равен 100.',
    when: 'Когда надо понять, торговля выросла или просто подорожала. Индекс нужен и как дефлятор для моделей.',
    limits: [UNIT_VALUES, COVER, 'Индекс цепной: ошибка одного года остаётся во всех следующих.'],
    refs: ['xpi2009', 'silver2009'],
    formula: FISHER,
    where: [['P_t', 'индекс цен Фишера: среднее геометрическое индексов Ласпейреса и Пааше'], ...PQ],
    formulaFor: (p) => {
      const over = p.variant === 'L' ? 'k,t−1' : p.variant === 'P' ? 'kt' : null;
      if (!over) return undefined;
      return {
        formula: eq(v('P', 't'), row(v('P', 't−1'), times, frac(total('k', v('p', 'kt'), v('q', over)), total('k', v('p', 'k,t−1'), v('q', over))))),
        where: [['P_t', p.variant === 'L' ? 'индекс цен Ласпейреса: веса прошлого года' : 'индекс цен Пааше: веса текущего года'], ...PQ],
      };
    },
    controls: [...controls, { k: 'variant', step: 'calc', label: 'Вид индекса', options: [{ id: 'F', label: 'Фишера', what: 'Среднее двух других, рекомендуют чаще всего' }, { id: 'L', label: 'Ласпейреса', what: 'Веса прошлого года, обычно завышает рост цен' }, { id: 'P', label: 'Пааше', what: 'Веса текущего года, обычно занижает' }] }],
    defaults: { countries: ['RUS'], years: ALL, flow: 'x', variant: 'F', cut: 5 },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Индекс цен ${flowOf({ ...p, flow: flowXM(p) }).g} ${whose(p)}${about(p)}: ${p.years[0]} год равен 100`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: pq(p, flowXM(p), 'V', 'Q'), expr: `${p.variant === 'L' ? 'ЛАСПЕЙРЕС' : p.variant === 'P' ? 'ПААШЕ' : 'ФИШЕР'}(V; Q; ${cutOf(p)})` }),
  },
  {
    id: 'volume-index',
    group: 'prices',
    name: 'Индекс физического объёма',
    short: 'Сколько товаров стало больше или меньше на самом деле, без влияния цен',
    aka: ['volume index', 'реальный экспорт', 'экспорт в постоянных ценах', 'количество'],
    what: 'Рост стоимости, из которого убран рост цен. Первый год равен 100.',
    when: 'Когда нужен реальный рост торговли, например для сравнения с ростом ВВП.',
    limits: [UNIT_VALUES, COVER],
    refs: ['xpi2009'],
    formula: eq(v('Q', 't'), row(v('Q', 't−1'), times, frac(row(total('k', v('V', 'kt')), op('/'), total('k', v('V', 'k,t−1'))), row(v('P', 't'), op('/'), v('P', 't−1'))))),
    where: [['V_kt', 'стоимость товара k в году t, все поставки'], ['P_t', 'индекс цен Фишера'], ...PQ],
    controls,
    defaults: { countries: ['RUS'], years: ALL, flow: 'x', cut: 5 },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Физический объём ${flowOf({ ...p, flow: flowXM(p) }).g} ${whose(p)}${about(p)}: ${p.years[0]} год равен 100`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [whole(p), ...pq(p, flowXM(p), 'W', 'Q')], expr: volume(p) }),
  },
  {
    id: 'price-volume',
    group: 'prices',
    name: 'Стоимость, цены и объём вместе',
    short: 'Из чего сложилось изменение торговли: из цен или из количества',
    aka: ['декомпозиция', 'разложение на цену и объём', 'price volume decomposition'],
    what: 'Три линии от одной точки: сколько стоила торговля, как менялись цены и как менялось количество.',
    when: 'Самый наглядный ответ на вопрос «выросли поставки или только цены».',
    limits: [UNIT_VALUES, COVER, 'Количество это вся стоимость, делённая на индекс цен. То есть товары без веса, как считается, дорожали вместе с остальными.'],
    refs: ['xpi2009', 'silver2009'],
    formula: r(frac(v('V', 't'), v('V', '0')), op('='), v('P', 't'), times, v('Q', 't')),
    where: [['V_0, V_t', 'стоимость всех поставок в первом году и в году t'], ['P_t', 'индекс цен Фишера, первый год равен 1'], ['Q_t', 'индекс физического объёма, первый год равен 1. На графике все три ряда умножены на 100']],
    controls: [ONE_SHEET('Страна', 1), FLOWS('x', 'm'), YEARS, PARTNERS, PRODUCTS, CUT],
    defaults: { countries: ['RUS'], years: ALL, flow: 'x', cut: 5 },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `${flowXM(p) === 'x' ? 'Экспорт' : 'Импорт'} ${whose(p)}${about(p)}: цены или объём, ${p.years[0]} год равен 100`,
    compute: (store, p) => {
      const sheet = (expr: string): Sheet => ({ countries: p.countries.slice(0, 1), years: p.years, blocks: [whole(p), ...pq(p, flowXM(p), 'W', 'Q')], expr, unit: { k: 'index' } });
      return several(store, [
        { id: 'value', label: 'Стоимость', sheet: sheet(`ИНДЕКС(V; ${p.years[0]})`) },
        { id: 'price', label: 'Цены', sheet: sheet(`ФИШЕР(W; Q; ${cutOf(p)})`) },
        { id: 'volume', label: 'Объём', sheet: sheet(volume(p)) },
      ]);
    },
    say: ({ table: x, broken }, p) => {
      const at = (i: number, k: number) => x!.y[i * x!.axis.labels.length + k];
      const { labels } = x!.axis;
      // Последний год, за который известны все три числа
      const last = labels.reduce((best, _, k) => ([0, 1, 2].every((i) => Number.isFinite(at(i, k))) ? k : best), 0);
      const what = `${flowXM(p) === 'x' ? 'экспорт' : 'импорт'} ${whose(p)}`;
      if (!last) return [`Сравнить не с чем: нет ни одной пары соседних лет, где у товаров известен вес, а цена за год не вышла за порог скачка (${fmt(cutOf(p), 1)}). ${flowXM(p) === 'x' ? 'Экспорт' : 'Импорт'} ${whose(p)} при этом может быть известен.`];
      const uneven = broken?.get('');
      if (uneven && !uneven.same(labels[0], labels[last])) return [`Сравнивать ${labels[last]} год с ${labels[0]} нельзя: ${uneven.what}. Стоимость и количество за эти годы неполные.`];
      const [value, price, volume] = [0, 1, 2].map((i) => at(i, last) - 100);
      const word = (d: number, up: string, down: string, still: string) => (Math.abs(d) < 0.5 ? still : `${d > 0 ? up : down} на ${fmt(Math.abs(d), 0)}${NBSP}%`);
      const top = labels.reduce((best, _, k) => (at(1, k) > at(1, best) ? k : best), 0);
      return [
        `С ${labels[0]} по ${labels[last]} год ${what} в долларах ${word(value, 'вырос', 'снизился', 'почти не изменился')}. Цены ${word(price, 'выросли', 'снизились', 'почти не изменились')}, количество ${word(volume, 'выросло', 'снизилось', 'почти не изменилось')}.`,
        `Выше всего цены были в ${labels[top]} году.`,
      ];
    },
  },
  {
    id: 'tot',
    group: 'prices',
    name: 'Условия торговли',
    short: 'Дорожает ли экспорт быстрее импорта',
    aka: ['terms of trade', 'net barter terms of trade', 'ценовые условия торговли', 'NBTT', 'income terms of trade', 'покупательная способность экспорта', 'purchasing power of exports', 'gross barter terms of trade', 'валовые условия торговли'],
    what: 'Индекс цен экспорта, делённый на индекс цен импорта. Больше 100: за тот же вывоз страна может купить больше, чем в первый год.',
    when: 'Классическая переменная в работах о сырьевых странах, курсе и росте.',
    limits: [UNIT_VALUES, COVER, 'У Всемирного банка и ЮНКТАД свои индексы условий торговли: они строятся иначе, поэтому числа могут отличаться.'],
    refs: ['xpi2009', 'silver2009', 'unctadtot'],
    formula: eq(id('ToT'), row(frac(v('P', 'x'), v('P', 'm')), times, num('100'))),
    where: [['P_x, P_m', 'индексы цен Фишера для экспорта и импорта'], ['покупательная способность', 'индекс стоимости экспорта, делённый на P_m'], ['валовые условия', 'индекс объёма импорта, делённый на индекс объёма экспорта']],
    formulaFor: (p) =>
      p.variant === 'income'
        ? {
            formula: eq(id('ITT'), row(frac(v('V', 'x'), v('P', 'm')), times, num('100'))),
            where: [['V_x', 'индекс стоимости экспорта, первый год равен 100'], ['P_m', 'индекс цен Фишера для импорта']],
          }
        : p.variant === 'gross'
          ? {
              formula: eq(id('GBTT'), row(frac(row(v('V', 'm'), op('/'), v('P', 'm')), row(v('V', 'x'), op('/'), v('P', 'x'))), times, num('100'))),
              where: [['V_m, V_x', 'индексы стоимости импорта и экспорта, первый год равен 100'], ['P_m, P_x', 'индексы цен Фишера для импорта и экспорта. Стоимость, делённая на цены, это физический объём']],
            }
          : undefined,
    controls: [ONE_SHEET('Страны', 11), YEARS, PARTNERS, PRODUCTS, CUT, { k: 'variant', step: 'calc', label: 'Какой индекс', options: [{ id: 'price', label: 'ценовые', what: 'Цены экспорта к ценам импорта' }, { id: 'income', label: 'покупательная способность экспорта', what: 'Сколько импорта можно купить на всю выручку от экспорта: её индекс делится на цены импорта' }, { id: 'gross', label: 'валовые', what: 'Физический объём импорта к физическому объёму экспорта' }] }],
    defaults: { countries: ['RUS', 'KAZ', 'UZB', 'CHN'], years: ALL, cut: 5, variant: 'price' },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `${p.variant === 'income' ? 'Покупательная способность экспорта' : p.variant === 'gross' ? 'Валовые условия торговли' : 'Условия торговли'} ${whose(p)}: ${p.years[0]} год равен 100`,
    sheet: (p) => {
      const [px, pm] = [`ФИШЕР(X; Q; ${cutOf(p)})`, `ФИШЕР(M; N; ${cutOf(p)})`];
      const all = (name: string, flow: 'x' | 'm') => trade(name, { flow, ...mates(p), ...goods(p) });
      const [sold, bought] = [`ИНДЕКС(V; ${p.years[0]})`, `ИНДЕКС(W; ${p.years[0]})`];
      return {
        countries: p.countries,
        years: p.years,
        blocks: [...(p.variant === 'income' ? [] : pq(p, 'x', 'X', 'Q')), ...pq(p, 'm', 'M', 'N'), ...(p.variant === 'income' || p.variant === 'gross' ? [all('V', 'x')] : []), ...(p.variant === 'gross' ? [all('W', 'm')] : [])],
        expr: p.variant === 'income' ? `${sold}/${pm}*100` : p.variant === 'gross' ? `(${bought}/${pm})/(${sold}/${px})*100` : `${px}/${pm}*100`,
        unit: { k: 'index' },
      };
    },
  },
  {
    id: 'price-gap',
    group: 'prices',
    name: 'Наценка для партнёра',
    short: 'Платит ли партнёр за тот же товар больше, чем остальные покупатели',
    aka: ['price premium', 'ценовая премия', 'санкционная наценка', 'ценовая дискриминация', 'unit value ratio'],
    what: 'Сколько партнёр заплатил за свой набор товаров и сколько этот же набор стоил бы по ценам для остальных стран. 100 значит, что цены одинаковые, 120 что партнёр платит на 20 % больше.',
    when: 'Когда проверяют, подорожал ли импорт из-за санкций, посредников или слабой конкуренции.',
    limits: ['Внутри кода партнёр может покупать более дорогие модели. Тогда это разница качества, а не наценка.', UNIT_VALUES, 'Считаются только товары, которые страна продаёт и партнёру, и остальным, и у которых известен вес, причём остальные купили по весу хотя бы 1 % от покупок партнёра.', 'Формула составлена для этого сайта по образцу индекса цен Пааше: веса это покупки партнёра. В работе о евразийском обходном пути стоимость единицы товара сравнивают регрессией, а не таким отношением.'],
    refs: ['chupilkin2025', 'silver2009'],
    formula: r(v('G', 'ij'), op('='), frac(total('k', v('p', 'ijk'), v('q', 'ijk')), total('k', v('p', 'iok'), v('q', 'ijk'))), times, num('100')),
    where: [['p_ijk', 'цена товара k из страны i для партнёра j'], ['p_iok', 'цена того же товара для всех остальных покупателей'], ['q_ijk', 'вес поставок партнёру']],
    formulaFor: (p) =>
      p.variant === 'sum'
        ? undefined
        : {
            formula: r(v('G', 'ij'), op('='), sub(text('Med'), id('k')), op('('), frac(v('p', 'ijk'), v('p', 'iok')), op(')'), times, num('100')),
            where: [['Med_k', 'медиана по товарам k: у половины товаров отношение цен больше, у половины меньше'], ['p_ijk', 'цена товара k из страны i для партнёра j'], ['p_iok', 'цена того же товара для всех остальных покупателей']],
          },
    controls: [ONE_SHEET('Кто продаёт', 11), { k: 'partner', step: 'data', label: 'Кто покупает' }, YEARS, PRODUCTS, { k: 'variant', step: 'calc', label: 'Как усреднить', options: [{ id: 'sum', label: 'по весу покупок', what: 'Крупные товары важнее' }, { id: 'median', label: 'медиана по товарам', what: 'Меньше боится выбросов' }] }],
    defaults: { countries: ['CHN'], years: ALL, partner: 'RUS', variant: 'median' },
    bands: [{ from: 0, to: 100, label: 'дешевле, чем другим' }, { from: 100, to: 1e9, label: 'дороже, чем другим' }],
    chart: 'line',
    sources: ['baci'],
    // Индекс может держаться на горстке товаров: говорим, какую часть всех поставок партнёру он видит
    notes: (run, p) => {
      const parts = run.runs.flatMap((r) => {
        const { A, H } = r.env as Record<string, Val & Pick<Grid, 'cover'>>;
        if (!A?.cover || !H) return [];
        const w = width(A);
        const price = new Map(H.items.map((it, i) => [it.id, H.y.subarray(i * w, (i + 1) * w)]));
        for (let t = w - 1; t >= 0; t--) {
          const all = A.cover[1][t];
          if (!(all > 0)) continue;
          const seen = A.items.reduce((s, it, i) => s + (price.get(it.id)?.[t]! > 0 ? A.y[i * w + t] : 0), 0);
          return [{ who: r.label, year: A.axis.labels[t], part: seen / all }];
        }
        return [];
      });
      const thin = parts.filter((x) => x.part < 0.8);
      if (!thin.length) return [];
      const said = thin.slice(0, 4).map((x) => `${thin.length > 1 || run.runs.length > 1 ? `${x.who}, ` : ''}${x.year}${NBSP}год: ${pct(x.part, x.part < 0.1 ? 2 : 0)}`).join('; ');
      return [(thin.some((x) => x.part < 0.3) ? warn : info)('Цены сравнили не у всех товаров', `Какая часть стоимости поставок ${countryLabel(p.partner ?? 'RUS', 'to')} попала в сравнение: ${said}. У остальных неизвестен вес, или другие страны этот товар почти не покупают.`)];
    },
    title: (p) => `Цены ${whose(p)} для ${countryLabel(p.partner ?? 'RUS', 'g')} по сравнению с остальными покупателями${about(p)}`,
    sheet: (p) => ({
      countries: p.countries.filter((c) => c !== (p.partner ?? 'RUS')),
      years: p.years,
      blocks: [
        trade('A', { flow: 'x', by: 'product', level: 6, partners: [p.partner ?? 'RUS'], weighed: true, ...goods(p) }),
        trade('Q', { flow: 'x', by: 'product', level: 6, partners: [p.partner ?? 'RUS'], weight: true, ...goods(p) }),
        trade('B', { flow: 'x', by: 'product', level: 6, weighed: true, ...goods(p) }),
        trade('R', { flow: 'x', by: 'product', level: 6, weight: true, ...goods(p) }),
        // Порог чуть меньше 1 %: вес в файлах хранится с семью знаками, и ровно 1 % иначе мог бы не пройти.
        // Цену нельзя брать по крохам: пять тонн угля, проданные другим, оценили бы миллионы тонн для партнёра
        calc('H', 'ЕСЛИ(R - Q >= Q/100.01; Q*(B - A)/(R - Q); 0)', 'покупки партнёра по ценам для остальных'),
      ],
      expr: p.variant === 'sum' ? 'СУММА(ЕСЛИПУСТО(A*H/H; 0))/СУММА(ЕСЛИПУСТО(H*A/A; 0))*100' : 'МЕДИАНА(A/H)*100',
      unit: { k: 'index' },
    }),
  },
];
