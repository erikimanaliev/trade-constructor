import { capital, fmt, NBSP } from '../format';
import { frac, id, num, op, sum } from '../formula';
import type { Block, Params, ReportedBlock, Sheet } from '../recipe';
import { countryLabel } from '../refs';
import { forPeriod, inPeriod, timesOf, value } from '../say';
import { USD } from '../unit';
import { about, ALL, BY, COUNTRIES, flowOf, FLOWS, minus, ONE_SHEET, PRODUCTS, r, series, times, trade, v, who, whose, YEARS } from './build';
import { several } from './several';
import type { Control, Indicator } from './types';

const said = (name: string, b: Partial<ReportedBlock>): Block => ({ id: name, kind: 'reported', who: 'this', flow: 'm', partner: 'world', products: [], by: 'total', freq: 'year', ...b });
const seller = (p: Params) => p.partner ?? 'CHN';
const REPORTERS = ['CHN', 'RUS', 'KAZ', 'UZB', 'KGZ', 'BLR', 'ARM', 'AZE', 'MDA', 'TJK'];
const WHY = 'Стороны считают по-разному: продавец без перевозки и страховки, покупатель с ними. Товар в пути, таможенные режимы и неизвестная страна назначения тоже дают разницу в десятки процентов.';
const SPAN: [number, number] = [2015, 2025];

/** Две стороны одного потока и свежие месяцы: UN Comtrade без поправок. */
export const MIRROR_INDICATORS: Indicator[] = [
  {
    id: 'sides',
    group: 'mirror',
    name: 'Зеркальная статистика: две стороны',
    short: 'Что об одной и той же торговле сообщили продавец, покупатель и что вышло в BACI',
    aka: ['mirror statistics', 'зеркальные данные', 'асимметрия', 'расхождение статистики', 'bilateral asymmetries'],
    what: 'Один поток, посчитанный тремя способами: по отчёту продавца, по отчёту покупателя и после согласования в базе BACI.',
    when: 'Перед любым выводом о торговле двух стран: если стороны расходятся в разы, показатели по этой паре ненадёжны.',
    limits: [WHY, 'Большой разрыв может говорить о серых схемах, но доказательством не служит.'],
    refs: ['marini2018', 'gaulier2010', 'imts2010'],
    formula: r(v('X', 'ij'), op('≟'), v('M', 'ji')),
    where: [['X_ij', 'экспорт страны i в страну j по отчёту i'], ['M_ji', 'импорт страны j из страны i по отчёту j']],
    controls: [ONE_SHEET('Кто покупает', 1), { k: 'partner', step: 'data', label: 'Кто продаёт', only: REPORTERS }, YEARS],
    defaults: { countries: ['KGZ'], years: SPAN, partner: 'CHN' },
    chart: 'line',
    sources: ['comtrade', 'baci'],
    title: (p) => `Экспорт ${countryLabel(seller(p), 'g')} ${countryLabel(p.countries[0] ?? 'KGZ', 'to')}: что сообщили обе стороны`,
    compute: (store, p) => {
      const me = p.countries[0] ?? 'KGZ';
      const sheet = (b: Block, years = p.years): Sheet => ({ countries: [], years, blocks: [b], expr: 'A' });
      const baci: [number, number] = [p.years[0], Math.min(p.years[1], ALL[1])];
      return several(store, [
        { id: 'seller', label: `Продавец: ${countryLabel(seller(p))}`, sheet: sheet(said('A', { who: seller(p), flow: 'x', partner: me })) },
        { id: 'buyer', label: `Покупатель: ${countryLabel(me)}`, sheet: sheet(said('A', { who: me, flow: 'm', partner: seller(p) })) },
        ...(baci[0] <= baci[1] ? [{ id: 'baci', label: 'BACI, согласованная оценка', sheet: sheet(trade('A', { who: seller(p), flow: 'x', partners: [me] }), baci) }] : []),
      ]);
    },
    say: ({ table: x }, p) => {
      const w = x!.axis.labels.length;
      const both = [...x!.axis.labels.keys()].filter((t) => x!.y[t] >= 0 && x!.y[w + t] >= 0);
      const t = both[both.length - 1];
      if (t === undefined) return ['Нет ни одного года, за который на сайте есть отчёты обеих сторон об этом потоке.'];
      const [a, b] = [x!.y[t], x!.y[w + t]];
      // Числа на сайте в целых тысячах: отчёт есть, но поставка мельче
      if (!a || !b) return [`За ${x!.axis.labels[t]} год отчёты есть у обеих сторон: ${countryLabel(seller(p))} сообщает ${a ? `о поставках на ${value(a, USD)}` : 'о поставках меньше 500 $'}, ${countryLabel(p.countries[0] ?? 'KGZ')} видит ввоз ${b ? `на ${value(b, USD)}` : 'меньше чем на 500 $'}. Во сколько раз они расходятся, по таким округлённым числам не посчитать.`];
      const ratio = Math.max(a, b) / Math.min(a, b);
      return [
        `За ${x!.axis.labels[t]} год ${countryLabel(seller(p))} сообщает о поставках на ${value(a, USD)}, ${countryLabel(p.countries[0] ?? 'KGZ')} видит ввоз на ${value(b, USD)}.`,
        ratio < 1.15 ? 'Стороны почти сходятся.' : `Разница в ${timesOf(ratio)}: покупатель показывает ${a > b ? 'меньше' : 'больше'}.`,
      ];
    },
  },
  {
    id: 'mirror-gap',
    group: 'mirror',
    name: 'Разрыв зеркальной статистики',
    short: 'Сколько процентов поставок продавца не видно у покупателя',
    aka: ['mirror gap', 'trade gap', 'зеркальный разрыв', 'misinvoicing', 'недоучёт импорта'],
    what: 'Разница между отчётами продавца и покупателя, делённая на отчёт продавца. Плюс 70 % значит, что покупатель показал лишь 30 % этих поставок.',
    when: 'Когда ищут пары стран, данным о которых нельзя верить на слово: для реэкспорта, серого импорта, проверки качества статистики.',
    limits: [WHY, 'Разрыв не показывает причину: занижение стоимости, транзит и ошибки выглядят одинаково.'],
    refs: ['marini2018', 'imts2010'],
    formula: r(v('G', 'ij'), op('='), frac(r(v('X', 'ij'), minus, v('M', 'ji')), v('X', 'ij')), times, num('100')),
    where: [['X_ij', 'сколько продала страна i по её отчёту'], ['M_ji', 'сколько купила страна j по её отчёту']],
    controls: [COUNTRIES('Кто покупает', 10), { k: 'partner', step: 'data', label: 'Кто продаёт', only: REPORTERS }, YEARS],
    defaults: { countries: ['KGZ', 'KAZ', 'UZB', 'ARM', 'RUS'], years: SPAN, partner: 'CHN' },
    chart: 'line',
    sources: ['comtrade'],
    title: (p) => `Какая часть экспорта ${countryLabel(seller(p), 'g')} не видна у покупателя: ${who({ ...p, countries: p.countries.filter((c) => c !== seller(p)) })}`,
    sheet: (p) => ({
      countries: p.countries.filter((c) => c !== seller(p)),
      years: p.years,
      blocks: [said('A', { who: seller(p), flow: 'x', partner: 'this' }), said('B', { flow: 'm', partner: seller(p) })],
      expr: '(A - B)/A',
      unit: { k: 'share' },
    }),
  },
  {
    id: 'fresh',
    group: 'mirror',
    name: 'Свежие месяцы',
    short: 'Помесячная торговля стран СНГ с Китаем, Россией и миром, до 2026 года',
    aka: ['месячные данные', 'monthly trade', 'оперативные данные', 'последние месяцы', 'Comtrade'],
    what: 'То, что страны сами сообщили за последние месяцы. Это свежее годовой базы на полтора-два года.',
    when: 'Когда важно, что происходит сейчас. Для выводов о годах берите BACI: там стороны согласованы.',
    limits: ['Это отчёт одной стороны, без поправок. Последние месяцы страны ещё уточняют.', 'Помесячно отчитываются Армения, Азербайджан, Казахстан, Кыргызстан, Молдова и Узбекистан. Месячных отчётов России, Беларуси и Китая на сайте нет.'],
    refs: ['imts2010', 'unsd2019'],
    formula: r(v('X', 'it'), op('='), sum(id('k'), v('x', 'ikt'))),
    where: [['x_ikt', 'что сообщила страна i о товаре k за месяц t']],
    controls: [
      { k: 'countries', step: 'data', label: 'Чей отчёт', max: 6, unions: false },
      FLOWS('m', 'x'),
      { k: 'partner', step: 'data', label: 'С кем', world: true, only: ['CHN', 'RUS'] },
      BY('Как показать', 'total', 'product'),
      YEARS,
      PRODUCTS,
      { k: 'variant', step: 'calc', label: 'Что показать', options: [{ id: 'level', label: 'за месяц', what: 'Как сообщила страна' }, { id: 'sum', label: 'за 12 месяцев', what: 'Скользящая сумма: убирает сезонность' }, { id: 'yoy', label: 'к тому же месяцу год назад', what: 'Прирост в процентах' }] },
    ],
    defaults: { countries: ['KAZ', 'UZB', 'KGZ', 'ARM'], years: [2021, 2026], flow: 'm', partner: 'CHN', by: 'total', variant: 'sum' },
    chart: 'line',
    sources: ['comtrade'],
    title: (p) => `${flowOf(p).n[0].toUpperCase()}${flowOf(p).n.slice(1)} ${whose(p)} ${p.partner && p.partner !== 'world' ? (p.flow === 'x' ? countryLabel(p.partner, 'to') : `из ${countryLabel(p.partner, 'g')}`) : ''} ${p.variant === 'yoy' ? 'к тому же месяцу год назад' : p.variant === 'sum' ? 'за 12 месяцев' : 'по месяцам'}${about(p)}`.replace(/ {2,}/g, ' '),
    sheet: (p) => ({
      countries: p.countries,
      years: p.years,
      blocks: [said('A', { flow: p.flow === 'x' ? 'x' : 'm', partner: p.partner ?? 'world', by: p.by === 'product' ? 'product' : 'total', products: p.products ?? [], freq: 'month' })],
      expr: p.variant === 'yoy' ? 'РОСТ(A; 12)' : p.variant === 'sum' ? 'СКОЛЬЗ(A; 12)*12' : 'A',
    }),
    // Страны отчитываются в разное время, поэтому у каждой свой последний месяц
    say: ({ table: x }, p) => {
      const w = x!.axis.labels.length;
      const list = x!.rows.slice(0, 5).flatMap((row, i) => {
        let t = w - 1;
        while (t >= 0 && Number.isNaN(x!.y[i * w + t])) t--;
        return t < 0 ? [] : [`${row.label}: ${value(x!.y[i * w + t], x!.unit)} ${forPeriod(x!.axis.labels[t])}`];
      });
      return [`${p.variant === 'sum' ? 'Сумма за 12 месяцев, которые закончились последним известным. ' : ''}${list.join('; ')}.`, ...(x!.rows.length > 5 ? [`Остальные строки, их ${x!.rows.length - 5}, смотрите в таблице.`] : [])];
    },
  },
];

const yoy = (v: number) => (Number.isNaN(v) ? 'неизвестен' : Math.abs(v) < 0.05 ? 'почти не изменился' : `${v > 0 ? 'больше' : 'меньше'} на ${fmt(Math.abs(v), 1)}${NBSP}%`);
const months = (code: string, years: [number, number], how?: string): Sheet => ({ countries: [], years, blocks: [series('A', code)], expr: how === 'yoy' ? 'РОСТ(A; 12)' : how === 'sum' ? 'СКОЛЬЗ(A; 12)*12' : 'A' });
const HOW: Control = { k: 'variant', step: 'calc', label: 'Что показать', options: [{ id: 'sum', label: 'за 12 месяцев', what: 'Скользящая сумма: убирает сезонность' }, { id: 'level', label: 'за месяц', what: 'Как опубликовано' }, { id: 'yoy', label: 'к тому же месяцу год назад', what: 'Прирост в процентах' }] };
export const RATE: Record<string, [string, string]> = {
  usd: ['fx.USD', 'Доллар'],
  eur: ['fx.EUR', 'Евро'],
  cny: ['fx.CNY', 'Юань'],
  kzt: ['fx.KZT', 'Тенге'],
  byn: ['fx.BYN', 'Белорусский рубль'],
  key: ['key', 'Ключевая ставка'],
  brent: ['brent', 'Нефть Brent'],
};

/** Месячные ряды Банка России и цены на нефть. */
export const MONEY_INDICATORS: Indicator[] = [
  {
    id: 'ru-trade-month',
    group: 'money',
    name: 'Торговля России по месяцам',
    short: 'Экспорт, импорт и сальдо по данным Банка России, самые свежие официальные цифры',
    aka: ['Банк России', 'ЦБ', 'внешняя торговля России', 'платёжный баланс', 'торговый баланс России'],
    what: 'Официальная сумма экспорта и импорта товаров. С 2022 года это почти единственный полный источник о торговле России.',
    when: 'Когда нужен общий объём и последние месяцы. По странам и товарам Банк России эти данные не раскрывает.',
    limits: ['Методология платёжного баланса отличается от таможенной и от BACI: итоги за год расходятся.', 'Последние месяцы предварительные, Банк России их пересматривает.'],
    refs: ['imts2010'],
    formula: r(v('B', 't'), op('='), v('X', 't'), minus, v('M', 't')),
    where: [['X_t, M_t', 'экспорт и импорт товаров за месяц'], ['B_t', 'торговый баланс']],
    controls: [YEARS, HOW],
    defaults: { countries: [], years: [2012, 2026], variant: 'sum' },
    chart: 'line',
    sources: ['cbr'],
    title: (p) => `Экспорт и импорт России ${p.variant === 'yoy' ? 'к тому же месяцу год назад' : p.variant === 'level' ? 'по месяцам' : 'за 12 месяцев'}`,
    compute: (store, p) =>
      several(store, [
        { id: 'x', label: 'Экспорт', sheet: months('cbr.x', p.years, p.variant) },
        { id: 'm', label: 'Импорт', sheet: months('cbr.m', p.years, p.variant) },
        ...(p.variant === 'yoy' ? [] : [{ id: 'b', label: 'Сальдо', sheet: months('cbr.b', p.years, p.variant) }]),
      ]),
    say: ({ table: x }, p) => {
      const w = x!.axis.labels.length;
      const [ex, im, b] = [0, 1, 2].map((i) => x!.y[(i + 1) * w - 1]);
      const at = x!.axis.labels[w - 1];
      if (p.variant === 'yoy') return [`${capital(inPeriod(at))} экспорт ${yoy(ex)}, импорт ${yoy(im)}. Это к тому же месяцу год назад.`];
      return [`${p.variant === 'level' ? capital(inPeriod(at)) : `За 12 месяцев по ${forPeriod(at).replace(/^(за|for) /, '')}`} экспорт ${value(ex, USD)}, импорт ${value(im, USD)}, сальдо ${value(b, USD)}.`];
    },
  },
  {
    id: 'settlement',
    group: 'money',
    name: 'В какой валюте платят',
    short: 'Доли рубля, валют недружественных и дружественных стран в расчётах России',
    aka: ['валютная структура расчётов', 'дедолларизация', 'доля рубля', 'юань', 'расчёты за экспорт', 'расчёты за импорт'],
    what: 'Какая часть денег за экспорт или импорт товаров и услуг прошла в рублях, в долларах, евро и других валютах недружественных стран и во всех остальных, прежде всего в юанях.',
    when: 'Когда пишут о дедолларизации и о том, как санкции изменили расчёты.',
    limits: ['Банк России считает оплату товаров и услуг вместе, поэтому это не только торговля товарами.', 'Это деньги, прошедшие через счета, а не стоимость поставок: оплата может прийти раньше или позже поставки.', 'Банк России не делит «дружественные» валюты: отдельно долю юаня узнать нельзя.'],
    refs: ['cbrsettle'],
    formula: r(v('s', 'c'), op('='), frac(v('V', 'c'), sum(id('c'), v('V', 'c'))), times, num('100')),
    where: [['V_c', 'поступления или платежи в валюте c']],
    controls: [FLOWS('x', 'm'), YEARS],
    defaults: { countries: [], years: [2019, 2026], flow: 'x' },
    chart: 'share',
    sources: ['cbr'],
    title: (p) => `Валюта расчётов за ${p.flow === 'm' ? 'импорт' : 'экспорт'} России`,
    compute: (store, p) => {
      const f = p.flow === 'm' ? 'm' : 'x';
      return several(store, [
        { id: 'rub', label: 'Рубли', sheet: months(`set.${f}.rub`, p.years) },
        { id: 'unf', label: 'Валюты недружественных стран', sheet: months(`set.${f}.unf`, p.years) },
        { id: 'oth', label: 'Валюты дружественных стран', sheet: months(`set.${f}.oth`, p.years) },
      ]);
    },
    say: ({ table: x }, p) => {
      const w = x!.axis.labels.length;
      const v = (i: number, t: number) => `${fmt(x!.y[i * w + t], 1)}${NBSP}%`;
      const [a, b] = [x!.axis.labels[0], x!.axis.labels[w - 1]];
      return [
        `${capital(inPeriod(b))} на рубли пришлось ${v(0, w - 1)} ${p.flow === 'm' ? 'оплаты импорта' : 'оплаты экспорта'}, на валюты недружественных стран ${v(1, w - 1)}, дружественных ${v(2, w - 1)}.`,
        `${capital(inPeriod(a))} было: рубли ${v(0, 0)}, валюты недружественных стран ${v(1, 0)}, дружественных ${v(2, 0)}.`,
      ];
    },
  },
  {
    id: 'rates',
    group: 'money',
    name: 'Курсы, ставка и нефть',
    short: 'Курс рубля, ключевая ставка Банка России и цена Brent по месяцам',
    aka: ['курс доллара', 'курс юаня', 'ключевая ставка', 'Brent', 'цена нефти', 'exchange rate'],
    what: 'Средние за месяц значения рядов, которые чаще всего объясняют торговлю России.',
    when: 'Чтобы сопоставить торговлю с курсом и ценой нефти или подготовить переменные для модели по месяцам.',
    limits: ['Курс за месяц это среднее по календарным дням: выходные и праздники идут по последнему установленному курсу. У самого Банка России средний курс за месяц считается иначе, и в месяцы резких скачков числа расходятся: за март 2022 года здесь 104,08 рубля за доллар, у него 103,68.', 'Доллар и евро с июня 2024 года Банк России считает по внебиржевым сделкам, поэтому эти два ряда не вполне однородны.', 'Brent это готовый месячный ряд Управления энергетической информации США (EIA). Среднее по дневным ценам, которые там же открыты для всех, за часть месяцев с ним не совпадает: дневной ряд неполный.'],
    refs: [],
    formula: r(v('e', 't'), op('='), frac(num('1'), id('n')), sum(id('d'), v('e', 'dt'))),
    where: [['e_dt', 'значение в день d месяца t'], ['n', 'число дней в месяце. Для Brent формула не нужна: месячную цену сразу публикует EIA']],
    controls: [{ k: 'variant', step: 'calc', label: 'Какой ряд', options: Object.entries(RATE).map(([k, [, label]]) => ({ id: k, label, what: k === 'key' ? 'Процентов годовых' : k === 'brent' ? 'Долларов за баррель' : 'Рублей' })) }, YEARS],
    defaults: { countries: [], years: [2012, 2026], variant: 'usd' },
    chart: 'line',
    sources: ['cbr', 'brent'],
    title: (p) => `${(RATE[p.variant ?? 'usd'] ?? RATE.usd)[1]} по месяцам`,
    sheet: (p) => months((RATE[p.variant ?? 'usd'] ?? RATE.usd)[0], p.years),
  },
];
