import type { ModelColumn, ModelSpec, Params, Recipe, Term, View } from '../engine/recipe';
import type { Preset } from './types';

export { PRESET_GROUPS, type Preset } from './types';

const ALL: [number, number] = [2012, 2024];
const indicator = (id: string, p: Params, view: View = {}): Recipe => ({ v: 1, mode: 'indicator', id, p, view });
const model = (m: ModelSpec, view: View = {}): Recipe => ({ v: 1, mode: 'model', model: m, view });

const ln = (v: string, more: Partial<Term> = {}): Term => ({ v, ln: true, ...more });
const V = (...ids: string[]): Term[] => ids.map((v) => ({ v }));
const col = (c: Pick<ModelColumn, 'y' | 'x'> & Partial<ModelColumn>): ModelColumn => ({ method: 'ols', fe: [], se: 'hc1', ...c });

const TIES = [ln('dist'), ...V('contig', 'lang', 'colony', 'fta', 'exussr')];
const MASSES = [ln('gdp_o'), ln('gdp_d')];
const GROWTH: Term[] = [{ v: 'NE.TRD.GNFS.ZS', lag: 1 }, ln('NY.GDP.PCAP.PP.KD', { lag: 1 }), { v: 'NE.GDI.FTOT.ZS' }, { v: 'FP.CPI.TOTL.ZG' }];

const INERTIA = (c: Partial<ModelColumn>) => col({ y: ln('NE.TRD.GNFS.ZS'), x: [ln('NE.TRD.GNFS.ZS', { lag: 1 }), ln('NY.GDP.PCAP.PP.KD')], se: 'cluster', ...c });

/** Готовые расчёты стартовой страницы. Каждый пересчитан независимым кодом: pipeline/crosscheck. */
export const PRESETS: Preset[] = [
  {
    id: 'china-in-russia',
    group: 'russia',
    question: 'Насколько Россия зависит от поставок из Китая?',
    lead: 'Доля Китая в импорте России по годам',
    tags: ['доля', 'импорт', 'Китай'],
    recipe: indicator('share', { countries: ['RUS'], years: ALL, flow: 'm', partner: 'CHN' }),
  },
  {
    id: 'few-suppliers',
    group: 'russia',
    question: 'Стало ли у России меньше поставщиков?',
    lead: 'Индекс концентрации HHI: импорт России и соседей по странам-партнёрам',
    tags: ['HHI', 'концентрация', 'риск'],
    recipe: indicator('hhi', { countries: ['RUS', 'KAZ', 'UZB', 'KGZ', 'ARM'], years: ALL, flow: 'm', by: 'partner', level: 4, variant: 'hhi' }),
  },
  {
    id: 'price-or-volume',
    group: 'russia',
    question: 'Экспорт России упал из-за цен или из-за объёмов?',
    lead: 'Индексы Фишера: стоимость разложена на цены и физический объём',
    tags: ['цены', 'индекс Фишера'],
    recipe: indicator('price-volume', { countries: ['RUS'], years: ALL, flow: 'x', cut: 5 }),
  },
  {
    id: 'ruble-settlement',
    group: 'russia',
    question: 'В какой валюте России платят за экспорт?',
    lead: 'Валютная структура расчётов по месяцам, данные Банка России',
    tags: ['валюта', 'расчёты', 'месяцы'],
    recipe: indicator('settlement', { countries: [], years: [2019, 2026], flow: 'x' }),
  },
  {
    id: 'russia-now',
    group: 'russia',
    question: 'Сколько Россия вывозит и ввозит сейчас?',
    lead: 'Экспорт, импорт и сальдо за последние 12 месяцев, данные Банка России',
    tags: ['месяцы', 'сальдо'],
    recipe: indicator('ru-trade-month', { countries: [], years: [2012, 2026], variant: 'sum' }),
  },
  {
    id: 'reexport',
    group: 'cis',
    question: 'Могли ли китайские товары идти в Россию через страны СНГ?',
    lead: 'Товары, которых сосед стал больше и ввозить из Китая, и вывозить в Россию',
    tags: ['реэкспорт', 'Китай', 'СНГ'],
    careful: 'Одновременный рост двух потоков не доказывает реэкспорт. Страна могла сама производить этот товар, продавать запасы или по-другому оформлять поставки. Чтобы говорить о перепродаже, нужны данные таможни по партиям, цены и происхождение товара.',
    recipe: indicator('corridor', { countries: ['KAZ', 'KGZ', 'UZB', 'ARM'], partner: 'CHN', dest: 'RUS', level: 4, years: [2019, 2024], base: 2021, products: [], variant: 'goods' }),
  },
  {
    id: 'two-sides',
    group: 'cis',
    question: 'Почему Китай видит больше поставок в Кыргызстан, чем сам Кыргызстан?',
    lead: 'Один и тот же поток в отчётах двух стран',
    tags: ['зеркальная статистика', 'Comtrade'],
    careful: 'Разница между отчётами не означает нарушений. Её дают транзит, разные правила записи страны назначения, стоимость доставки и пересчёт валют.',
    recipe: indicator('sides', { countries: ['KGZ'], years: [2015, 2025], partner: 'CHN' }),
  },
  {
    id: 'eaeu-tariff',
    group: 'cis',
    question: 'Как изменилась пошлина на китайские товары, когда Кыргызстан и Армения вошли в ЕАЭС?',
    lead: 'Средняя ставка по всем товарам за 2013, 2016 и 2019 годы, данные CEPII',
    tags: ['пошлины', 'ЕАЭС', 'Китай'],
    careful: 'Это ставки из тарифа, а не собранные деньги. У Армении и Кыргызстана после вступления были временные исключения из общего тарифа, поэтому их средняя не сразу совпала с российской.',
    recipe: indicator('tariff-pair', { countries: ['KGZ', 'ARM', 'KAZ', 'RUS'], partner: 'CHN', years: ALL }),
  },
  {
    id: 'kazakhstan-strengths',
    group: 'cis',
    question: 'В каких товарах Казахстан сильнее всего?',
    lead: 'Выявленное сравнительное преимущество, индекс Баласса (RCA)',
    tags: ['RCA', 'специализация'],
    recipe: indicator('rca', { countries: ['KAZ'], years: ALL, level: 4 }),
  },
  {
    id: 'eaeu-inside',
    group: 'cis',
    question: 'Торгуют ли страны ЕАЭС между собой больше, чем раньше?',
    lead: 'Доля внутренней торговли в экспорте союзов: ЕАЭС, СНГ, Евросоюз, АСЕАН',
    tags: ['ЕАЭС', 'интеграция'],
    recipe: indicator('regional-share', { countries: ['u:eaeu', 'u:cis', 'u:eu', 'u:asean'], years: ALL, flow: 'x' }),
  },
  {
    id: 'same-goods',
    group: 'cis',
    question: 'Обмениваются ли соседи с Россией одинаковыми товарами?',
    lead: 'Индекс Грубеля и Ллойда: внутриотраслевая торговля',
    tags: ['GL', 'внутриотраслевая торговля'],
    recipe: indicator('gl', { countries: ['KAZ', 'BLR', 'KGZ', 'ARM', 'UZB', 'CHN'], years: ALL, partner: 'RUS', by: 'total', level: 6 }),
  },
  {
    id: 'complexity',
    group: 'structure',
    question: 'Чья экономика сложнее?',
    lead: 'Индекс экономической сложности (ECI) по экспорту товаров из четырёх знаков',
    tags: ['ECI', 'сложность'],
    recipe: indicator('eci', { countries: ['g:exussr', 'CHN', 'TUR', 'IND', 'IRN', 'VNM', 'POL', 'DEU', 'JPN', 'USA'], years: [2024, 2024] }),
  },
  {
    id: 'next-goods',
    group: 'structure',
    question: 'Какие товары Узбекистану освоить проще всего?',
    lead: 'Пространство товаров: что страна пока не вывозит с преимуществом, но к чему уже близка',
    tags: ['пространство товаров', 'близость'],
    careful: 'Близость товаров посчитана по тому, что страны мира вывозят вместе. Она показывает, где навыки похожи, но не учитывает цены, логистику, политику и наличие инвесторов.',
    recipe: indicator('space', { countries: ['UZB'], years: [2019, 2024], products: [], variant: 'near' }),
  },
  {
    id: 'rivals',
    group: 'structure',
    question: 'Кто вывозит почти то же, что и Россия?',
    lead: 'Индекс Фингера и Крейнина: сходство экспортных корзин',
    tags: ['сходство экспорта', 'конкуренты'],
    recipe: indicator('fk', { countries: ['KAZ', 'AZE', 'NOR', 'SAU', 'CAN', 'IRN'], years: ALL, partner: 'RUS', level: 4 }),
  },
  {
    id: 'new-markets',
    group: 'structure',
    question: 'За счёт чего растёт экспорт Узбекистана?',
    lead: 'Постоянные доли рынка: рост мира, выбор товаров, выбор рынков и сила самой страны',
    tags: ['CMS', 'рост экспорта'],
    recipe: indicator('cms', { countries: ['UZB', 'KAZ'], by: 'total', years: [2019, 2024], products: [], exceptProducts: [], variant: 'world' }),
  },
  {
    id: 'gravity',
    group: 'econ',
    question: 'Насколько расстояние мешает торговле?',
    lead: 'Гравитационная модель за 2019 год: МНК и PPML, без эффектов стран и с ними',
    tags: ['гравитация', 'PPML', 'эффекты стран'],
    recipe: model({
      data: 'pairs',
      sample: { years: [2019, 2019] },
      cols: [
        col({ y: ln('v'), x: [...MASSES, ...TIES] }),
        col({ y: { v: 'v' }, x: [...MASSES, ...TIES], method: 'ppml' }),
        col({ y: ln('v'), x: TIES, fe: ['i', 'j'], se: 'cluster' }),
        col({ y: { v: 'v' }, x: TIES, method: 'ppml', fe: ['i', 'j'], se: 'cluster' }),
      ],
    }),
  },
  {
    id: 'tariff-elasticity',
    group: 'econ',
    question: 'Сколько торговли теряется из-за пошлины?',
    lead: 'Гравитационная модель с пошлиной между парами стран, PPML, 2013, 2016 и 2019 годы',
    tags: ['пошлины', 'гравитация', 'PPML', 'эластичность'],
    careful: 'Столбцы 1 и 2 сравнивают разные пары стран: низкие пошлины часто там, где страны и без того близки. Столбец 3 следит за самими парами, но видит только быструю реакцию на изменение ставки. Пошлина здесь средняя по всем товарам.',
    recipe: model({
      data: 'pairs',
      sample: { years: [2013, 2019] },
      cols: [
        col({ y: { v: 'v' }, x: [ln('tariff'), ln('dist'), ...V('contig', 'lang', 'colony')], method: 'ppml', fe: ['it', 'jt'], se: 'cluster', cluster: ['ij'] }),
        col({ y: { v: 'v' }, x: [ln('tariff'), ln('dist'), ...V('contig', 'lang', 'colony', 'fta')], method: 'ppml', fe: ['it', 'jt'], se: 'cluster', cluster: ['ij'] }),
        col({ y: { v: 'v' }, x: [ln('tariff')], method: 'ppml', fe: ['it', 'jt', 'ij'], se: 'cluster', cluster: ['ij'] }),
      ],
    }),
  },
  {
    id: 'china-to-cis',
    group: 'econ',
    question: 'Выросли ли поставки Китая в СНГ после 2022 года сильнее обычного?',
    lead: 'Событийный анализ на панели пар стран, эффекты экспортёра-года, импортёра-года и пары',
    tags: ['событие', 'панель', 'PPML'],
    careful: 'Модель показывает, что поставки в эти страны выросли сильнее, чем обычная торговля Китая и обычный ввоз этих стран. Почему так вышло, она не говорит: спрос, новые дороги, курс и перепродажа выглядят одинаково.',
    recipe: model({
      data: 'pairs',
      sample: { years: [2015, 2024] },
      event: { year: 2022, from: ['CHN'], to: ['g:cis'], label: 'Китай в СНГ после 2022 года' },
      cols: [
        col({ y: ln('v'), x: V('event'), fe: ['it', 'jt', 'ij'], se: 'cluster', cluster: ['ij'] }),
        col({ y: { v: 'v' }, x: V('event'), method: 'ppml', fe: ['it', 'jt', 'ij'], se: 'cluster', cluster: ['ij'] }),
      ],
    }),
  },
  {
    id: 'trade-potential',
    group: 'econ',
    question: 'С кем Казахстан торгует меньше, чем мог бы?',
    lead: 'Торговый потенциал: факт против прогноза гравитационной модели',
    tags: ['потенциал', 'гравитация', 'PPML'],
    careful: 'Разрыв с моделью это не обещание роста. Модель не знает про запреты, качество товаров и мощности, а для малых потоков ошибается в разы.',
    recipe: model({
      data: 'pairs',
      sample: { years: [2021, 2021] },
      focus: ['KAZ'],
      cols: [col({ name: 'PPML', y: { v: 'v' }, x: [...MASSES, ln('pop_o'), ln('pop_d'), ln('dist'), ...V('contig', 'lang', 'colony', 'fta', 'eaeu', 'exussr')], method: 'ppml' })],
    }, { chart: 'fit' }),
  },
  {
    id: 'openness-growth',
    group: 'econ',
    question: 'Быстрее ли растут страны, которые больше торгуют?',
    lead: 'Панель стран за 2000–2024 годы: открытость, инвестиции и рост ВВП на душу',
    tags: ['панель', 'рост', 'эффекты стран и лет'],
    careful: 'Быстрый рост сам увеличивает торговлю, поэтому связь может идти в обратную сторону. Это связь внутри стран во времени, а не доказанное влияние открытости.',
    recipe: model({
      data: 'panel',
      sample: { years: [2000, 2024], minPop: 1 },
      cols: [
        col({ y: { v: 'NY.GDP.PCAP.KD.ZG' }, x: GROWTH, se: 'cluster', cluster: ['c'] }),
        col({ y: { v: 'NY.GDP.PCAP.KD.ZG' }, x: GROWTH, fe: ['c'], se: 'cluster', cluster: ['c'] }),
        col({ y: { v: 'NY.GDP.PCAP.KD.ZG' }, x: GROWTH, fe: ['c', 't'], se: 'cluster', cluster: ['c'] }),
        col({ y: { v: 'NY.GDP.PCAP.KD.ZG' }, x: GROWTH, fe: ['c', 't'], se: 'dk' }),
      ],
    }),
  },
  {
    id: 'diversification-curve',
    group: 'econ',
    question: 'Расширяют ли страны набор экспорта, когда богатеют?',
    lead: 'Кривая диверсификации: индекс Тейла экспорта и доход на душу с квадратом',
    tags: ['диверсификация', 'квадрат', 'точка разворота'],
    careful: 'Столбцы 1 и 2 сравнивают разные страны между собой, столбец 3 следит за самими странами год за годом. Изгиб кривой не доказан ни в одном из них.',
    recipe: model({
      data: 'panel',
      sample: { years: [2012, 2024], minPop: 1 },
      cols: [
        col({ y: { v: 'txk' }, x: [ln('NY.GDP.PCAP.PP.KD'), ln('NY.GDP.PCAP.PP.KD', { sq: true })], fe: ['t'], se: 'cluster', cluster: ['c'] }),
        col({ y: { v: 'txk' }, x: [ln('NY.GDP.PCAP.PP.KD'), ln('NY.GDP.PCAP.PP.KD', { sq: true }), ln('SP.POP.TOTL')], fe: ['t'], se: 'cluster', cluster: ['c'] }),
        col({ y: { v: 'txk' }, x: [ln('NY.GDP.PCAP.PP.KD'), ln('NY.GDP.PCAP.PP.KD', { sq: true })], fe: ['c', 't'], se: 'cluster', cluster: ['c'] }),
      ],
    }),
  },
  {
    id: 'distance-quantiles',
    group: 'econ',
    question: 'Расстояние мешает слабым торговым связям сильнее, чем сильным?',
    lead: 'Квантильная гравитационная модель за 2019 год: слабые связи, обычные и сильные',
    tags: ['гравитация', 'квантили', 'расстояние'],
    careful: 'Пары стран, которые совсем не торгуют, сюда не входят: у нуля нет логарифма. Слабая связь здесь это поток, который меньше ожидаемого при таких расстоянии, языке и соглашениях.',
    recipe: model({
      data: 'pairs',
      sample: { years: [2019, 2019] },
      cols: [0.1, 0.5, 0.9].map((tau) => col({ y: ln('v'), x: TIES, method: 'qr', tau, fe: ['i', 'j'], se: 'cluster', cluster: ['i', 'j'] })),
    }),
  },
  {
    id: 'openness-inertia',
    group: 'econ',
    question: 'Если торговля страны просела, быстро ли она вернётся?',
    lead: 'Динамическая панель: какая часть отклонения открытости переходит на следующий год',
    tags: ['GMM', 'инерция', 'открытость'],
    careful: 'Столбцы 1 и 2 ошибаются в разные стороны и показывают границы. Столбец 3 здесь почти бесполезен: когда показатель меняется медленно, его прошлые значения плохие инструменты для изменений. Столбец 4 проходит все проверки, но его интервал включает единицу, поэтому нельзя исключить, что отклонения не исчезают совсем.',
    recipe: model({
      data: 'panel',
      sample: { years: ALL, minPop: 1 },
      cols: [
        INERTIA({ fe: ['t'], cluster: ['c'] }),
        INERTIA({ fe: ['c', 't'], cluster: ['c'] }),
        INERTIA({ fe: ['t'], method: 'gmm', endogenous: ['ln_gdppc_ppp'] }),
        INERTIA({ fe: ['t'], method: 'gmm', endogenous: ['ln_gdppc_ppp'], gmm: { system: true } }),
      ],
    }),
  },
  {
    id: 'armenia-twin',
    group: 'econ',
    question: 'Каким был бы импорт Армении без скачка после 2022 года?',
    lead: 'Синтетический контроль: Армения против двойника, собранного из других стран',
    tags: ['синтетический контроль', 'Армения', 'событие'],
    careful: 'Метод показывает размер разрыва, а не его причину. В те же годы сошлись перенаправление поставок через Армению, приезд людей и денег из России и последствия войны 2020 года. Импорт в текущих долларах, поэтому в нём есть и рост цен.',
    recipe: model({
      data: 'panel',
      task: 'synth',
      sample: { years: [1996, 2024], minPop: 1 },
      cols: [col({ y: ln('TM.VAL.MRCH.CD.WT'), x: [], se: 'cluster', cluster: ['c'] })],
      event: { year: 2022, countries: ['ARM'], label: 'После начала 2022 года' },
      control: { without: ['g:cis', 'GEO', 'UKR'] },
    }),
  },
  {
    id: 'ruble-and-imports',
    group: 'econ',
    question: 'Как курс рубля и нефть связаны с импортом России?',
    lead: 'Месячные изменения с 2012 года, ошибки Ньюи и Уэста',
    tags: ['временной ряд', 'курс', 'нефть', 'HAC'],
    careful: 'Курс, нефть и импорт влияют друг на друга в одном и том же месяце, поэтому коэффициент не говорит, что будет, если изменится только курс. Весной 2022 года всё менялось сразу и резко: в столбце 3 март 2022 года учтён отдельно.',
    recipe: model({
      data: 'series',
      sample: { years: [2012, 2026] },
      cols: [
        col({ y: ln('cbr.m', { d: true }), x: [ln('fx.USD', { d: true }), ln('brent', { d: true })], se: 'hac' }),
        col({ y: ln('cbr.m', { d: true }), x: [ln('fx.USD', { d: true }), ln('brent', { d: true }), { v: 'season' }], se: 'hac' }),
        col({ y: ln('cbr.m', { d: true }), x: [ln('fx.USD', { d: true }), ln('brent', { d: true }), { v: 'season' }, { v: 'month.2022-03' }], se: 'hac' }),
      ],
    }),
  },
  {
    id: 'import-forecast',
    group: 'econ',
    question: 'Можно ли предсказать импорт России на год вперёд?',
    lead: 'Сезонная ARIMA против простого прогноза: проверка на последних 36 месяцах',
    tags: ['прогноз', 'ARIMA', 'месяцы'],
    careful: 'Прогноз продолжает прошлые темп и сезонность и ничего не знает о будущих событиях. На год вперёд он на прошлых месяцах не точнее, чем просто повторить прошлый год, поэтому смотреть стоит на интервал, а не на линию.',
    recipe: model({
      data: 'series',
      task: 'forecast',
      sample: { years: [2012, 2026] },
      cols: [col({ y: ln('cbr.m'), x: [], se: 'hac' })],
    }),
  },
  {
    id: 'ruble-first',
    group: 'econ',
    question: 'Что меняется раньше: курс рубля или импорт?',
    lead: 'VAR по месячным изменениям: причинность по Грейнджеру и отклик импорта на скачок курса и нефти',
    tags: ['VAR', 'Грейнджер', 'отклики'],
    careful: 'Проверка показывает, что происходит раньше, а не что чего причина. Курс и импорт могут двигаться вместе из-за третьего события, как весной 2022 года. Обратная связь, от импорта к курсу, видна только из-за апреля 2022 года, поэтому выводом её не считаем.',
    recipe: model({
      data: 'series',
      task: 'var',
      sample: { years: [2012, 2026] },
      cols: [col({ y: ln('cbr.m', { d: true }), x: [ln('fx.USD', { d: true }), ln('brent', { d: true }), { v: 'season' }], se: 'hac' })],
    }),
  },
  {
    id: 'oil-and-exports',
    group: 'econ',
    question: 'Есть ли у экспорта России долгосрочная связь с ценой нефти?',
    lead: 'Коинтеграция: Энгл-Грейнджер, Йохансен и тест границ ARDL по месяцам с 2012 года',
    tags: ['коинтеграция', 'ARDL', 'нефть'],
    careful: 'Санкции и скидки на российскую нефть меняли саму связь. Если на всём отрезке её не видно, это не значит, что её не было в отдельные годы.',
    recipe: model({
      data: 'series',
      task: 'coint',
      sample: { years: [2012, 2026] },
      cols: [col({ y: ln('cbr.x'), x: [ln('brent'), ln('fx.USD'), { v: 'season' }], se: 'hac' })],
    }),
  },
];

export const PRESET = new Map(PRESETS.map((p) => [p.id, p]));
