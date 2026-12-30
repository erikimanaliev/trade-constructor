import { SERIES as SERIES_INFO } from '../data/series';
import { capital, NBSP, period } from '../format';
import type { DataKind, Variable } from './types';

/**
 * Переменные, из которых собираются модели. Подписи видит человек, code попадает в выгруженную таблицу
 * и в код для Python, R и Stata.
 */
const TRADE = 'Торговля';
const SIZE = 'Размер экономики';
const FAR = 'Расстояние и соседство';
const PAST = 'Язык, история, право';
const DEAL = 'Соглашения и союзы';
const TIME = 'Время и события';

const PAIRS: Variable[] = [
  { id: 'v', code: 'trade', label: 'Торговля', group: TRADE, what: 'Поток товаров от экспортёра к импортёру за год, тыс. долларов, BACI.', source: 'baci', unit: 'тыс. $', log: true, outcome: true, sym: ['X', 'ijt'] },

  { id: 'gdp_o', code: 'gdp_o', label: 'ВВП экспортёра', group: SIZE, what: 'ВВП страны-экспортёра в текущих долларах, Всемирный банк.', source: 'wb', unit: '$', log: true, sym: ['Y', 'it'] },
  { id: 'gdp_d', code: 'gdp_d', label: 'ВВП импортёра', group: SIZE, what: 'ВВП страны-импортёра в текущих долларах, Всемирный банк.', source: 'wb', unit: '$', log: true, sym: ['Y', 'jt'] },
  { id: 'gdppc_o', code: 'gdppc_o', label: 'ВВП на душу у экспортёра', group: SIZE, what: 'ВВП на жителя страны-экспортёра в текущих долларах.', source: 'wb', unit: '$', log: true, sym: ['y', 'it'] },
  { id: 'gdppc_d', code: 'gdppc_d', label: 'ВВП на душу у импортёра', group: SIZE, what: 'ВВП на жителя страны-импортёра в текущих долларах.', source: 'wb', unit: '$', log: true, sym: ['y', 'jt'] },
  { id: 'pop_o', code: 'pop_o', label: 'Население экспортёра', group: SIZE, what: 'Число жителей страны-экспортёра.', source: 'wb', unit: 'чел.', log: true, sym: ['POP', 'it'] },
  { id: 'pop_d', code: 'pop_d', label: 'Население импортёра', group: SIZE, what: 'Число жителей страны-импортёра.', source: 'wb', unit: 'чел.', log: true, sym: ['POP', 'jt'] },

  { id: 'dist', code: 'dist', label: 'Расстояние', group: FAR, what: 'Расстояние между крупнейшими городами двух стран, км, CEPII. Одно значение на все годы, по данным за 2021 год.', source: 'gravity', unit: 'км', log: true, fixed: true, sym: ['DIST', 'ij'] },
  { id: 'distw', code: 'distw', label: 'Расстояние с учётом расселения', group: FAR, what: 'Среднее расстояние между городами двух стран с весами по населению, км, CEPII. Одно значение на все годы, по данным за 2021 год.', source: 'gravity', unit: 'км', log: true, fixed: true, sym: ['DISTW', 'ij'] },
  { id: 'remote_o', code: 'remote_o', label: 'Удалённость экспортёра', group: FAR, what: 'Среднее расстояние от экспортёра до всех рынков с весами по их ВВП. Грубая замена эффектам стран.', source: 'gravity', unit: 'км', log: true, sym: ['REM', 'it'] },
  { id: 'remote_d', code: 'remote_d', label: 'Удалённость импортёра', group: FAR, what: 'Среднее расстояние от импортёра до всех поставщиков с весами по их ВВП. Грубая замена эффектам стран.', source: 'gravity', unit: 'км', log: true, sym: ['REM', 'jt'] },
  { id: 'contig', code: 'contig', label: 'Общая граница', group: FAR, what: 'Страны граничат по суше.', source: 'gravity', dummy: true, fixed: true, sym: ['CNTG', 'ij'], when: 'Между странами с общей границей' },

  { id: 'lang', code: 'lang', label: 'Общий официальный язык', group: PAST, what: 'У стран есть общий государственный или основной официальный язык.', source: 'gravity', dummy: true, fixed: true, sym: ['LANG', 'ij'], when: 'Между странами с общим официальным языком' },
  { id: 'lang9', code: 'lang9', label: 'Общий разговорный язык', group: PAST, what: 'На одном языке говорят не меньше 9 % жителей каждой из стран.', source: 'gravity', dummy: true, fixed: true, sym: ['LANG9', 'ij'], when: 'Между странами, где говорят на одном языке,' },
  { id: 'colony', code: 'colony', label: 'Колониальное прошлое пары', group: PAST, what: 'Одна из стран когда-то управляла другой. У России CEPII отмечает только Финляндию, республики СССР такими парами не считает. Если в базе пусто (например, Китай и Гонконг), стоит ноль.', source: 'gravity', dummy: true, fixed: true, sym: ['CLNY', 'ij'], when: 'Между странами с колониальным прошлым' },
  { id: 'comcol', code: 'comcol', label: 'Общая метрополия', group: PAST, what: 'После 1945 года обе страны были колониями одной метрополии.', source: 'gravity', dummy: true, fixed: true, sym: ['COMCOL', 'ij'], when: 'Между бывшими колониями одной метрополии' },
  { id: 'sibling', code: 'sibling', label: 'Общий колонизатор', group: PAST, what: 'У обеих стран когда-либо был один и тот же колонизатор, так это определяет CEPII. Сама метрополия с бывшей колонией сюда не входит: у России и Казахстана стоит ноль, у Казахстана и Киргизии единица. Для Китая с Гонконгом и Тайванем, Израиля с Палестиной данных нет.', source: 'gravity', dummy: true, fixed: true, sym: ['SIBL', 'ij'], when: 'Между странами, у которых был общий колонизатор,' },
  { id: 'relig', code: 'relig', label: 'Близость религий', group: PAST, what: 'Вероятность, что два случайных жителя этих стран оба католики, оба протестанты или оба мусульмане, от 0 до 1. Других религий CEPII не учитывает, поэтому, например, у России и Армении ноль.', source: 'gravity', fixed: true, sym: ['RELIG', 'ij'], step: 'на 0,1', size: 0.1 },
  { id: 'legal', code: 'legal', label: 'Общая правовая система', group: PAST, what: 'Законы двух стран восходят к одной правовой семье.', source: 'gravity', dummy: true, fixed: true, sym: ['LEGAL', 'ij'], when: 'Между странами одной правовой семьи' },

  { id: 'fta', code: 'fta', label: 'Торговое соглашение', group: DEAL, what: 'Действует соглашение о свободной торговле, о котором уведомили ВТО, по списку CEPII. Список неполный: например, соглашений России с Вьетнамом и Сербией в нём нет. Данные есть по 2021 год, дальше держим значение 2021 года.', source: 'gravity', dummy: true, years: [1995, 2021], sym: ['FTA', 'ijt'], when: 'При действующем торговом соглашении' },
  { id: 'tariff', code: 'tariff', label: '1 + пошлина', as: 'цена с пошлиной', group: DEAL, what: 'Средняя пошлина импортёра на товары экспортёра с учётом льгот: 1,05 значит 5 %. В логарифме коэффициент показывает, на сколько процентов меняется торговля, когда пошлина удорожает товар на 1 %. Есть только 2010, 2013, 2016 и 2019 годы, CEPII MAcMap.', source: 'macmap', log: true, years: [2010, 2019], step: 'на 1 % от цены без пошлины', size: 0.01, sym: ['(1+τ)', 'ijt'] },
  { id: 'eaeu', code: 'eaeu', label: 'ЕАЭС', group: DEAL, what: 'Обе страны в Евразийском экономическом союзе; с 2010 по 2014 год в Таможенном союзе России, Беларуси и Казахстана.', source: 'gravity', dummy: true, sym: ['EAEU', 'ijt'], when: 'Внутри ЕАЭС' },
  { id: 'cis', code: 'cis', label: 'СНГ', group: DEAL, what: 'Обе страны входят в СНГ по нынешнему составу, одинаковому для всех лет: бывшие участники, например Грузия до 2009 года, не отмечены.', source: 'gravity', dummy: true, fixed: true, sym: ['CIS', 'ij'], when: 'Внутри СНГ' },
  { id: 'exussr', code: 'exussr', label: 'Бывший СССР', group: DEAL, what: 'Обе страны были республиками СССР.', source: 'gravity', dummy: true, fixed: true, sym: ['USSR', 'ij'], when: 'Между бывшими республиками СССР' },
  { id: 'wto', code: 'wto', label: 'Обе в ВТО', group: DEAL, what: 'Обе страны в этом году состоят во Всемирной торговой организации.', source: 'gravity', dummy: true, sym: ['WTO', 'ijt'], when: 'Когда обе страны в ВТО,' },
  { id: 'eu', code: 'eu', label: 'Обе в Евросоюзе', group: DEAL, what: 'Обе страны в этом году состоят в Евросоюзе.', source: 'gravity', dummy: true, sym: ['EU', 'ijt'], when: 'Внутри Евросоюза' },

  { id: 'event', code: 'event', label: 'Событие', group: TIME, what: 'Единица для выбранных пар стран начиная с года события. Какие пары и какой год, задаётся рядом.', source: 'baci', dummy: true, sym: ['EVENT', 'ijt'], when: 'После события у выбранных пар' },
];

const INDEX = 'Структура торговли (BACI)';
const VOLUME = 'Объёмы торговли';
const ECON = 'Экономика';
const PEOPLE = 'Население и труд';
const FOREIGN = 'Внешняя торговля';
const PRICES = 'Цены, курс, кредит';
const MADE = 'Отрасли';
const RULES = 'Технологии и институты';

const wb = (id: string, code: string, label: string, group: string, what: string, more: Partial<Variable> = {}): Variable => ({ id, code, label, group, what: `${what} Всемирный банк.`, source: 'wb', outcome: true, ...more });
const baci = (id: string, label: string, group: string, what: string, more: Partial<Variable> = {}): Variable => ({ id, code: id, label, group, what, source: 'baci', outcome: true, ...more });
const PP = 'на 1 процентный пункт';

const PANEL: Variable[] = [
  baci('x', 'Экспорт товаров', VOLUME, 'Экспорт страны во все страны, тыс. долларов.', { unit: 'тыс. $', log: true }),
  baci('m', 'Импорт товаров', VOLUME, 'Импорт страны из всех стран, тыс. долларов.', { unit: 'тыс. $', log: true }),
  baci('nxk', 'Число экспортных товаров', VOLUME, 'Сколько товарных субпозиций (6 знаков) страна вывозит на 1 тыс. долларов и больше.', { log: true, unit: 'шт.' }),

  baci('hxp', 'Концентрация экспорта по странам', INDEX, 'Индекс HHI по странам-покупателям, от 0 до 10 000.', { step: 'на 1 000 пунктов', size: 1000, unit: 'пунктов' }),
  baci('hmp', 'Концентрация импорта по странам', INDEX, 'Индекс HHI по странам-поставщикам, от 0 до 10 000.', { step: 'на 1 000 пунктов', size: 1000, unit: 'пунктов' }),
  baci('hxk', 'Концентрация экспорта по товарам', INDEX, 'Индекс HHI по товарным позициям (4 знака), от 0 до 10 000.', { step: 'на 1 000 пунктов', size: 1000, unit: 'пунктов' }),
  baci('hmk', 'Концентрация импорта по товарам', INDEX, 'Индекс HHI ввоза по товарным позициям (4 знака), от 0 до 10 000.', { step: 'на 1 000 пунктов', size: 1000, unit: 'пунктов' }),
  baci('txk', 'Индекс Тейла экспорта', INDEX, 'Неравномерность экспорта по товарам: чем больше, тем уже набор. Ноль значит, что все товары вывозятся поровну.'),
  baci('dxk', 'Число сильных товаров', INDEX, 'По скольким товарным позициям у страны есть выявленное преимущество (RCA не меньше 1).', { log: true, unit: 'шт.' }),
  baci('eci', 'Сложность экономики (ECI)', INDEX, 'Индекс экономической сложности Идальго и Хаусманна: чем выше, тем разнообразнее и реже встречается то, что страна вывозит.'),
  baci('glw', 'Внутриотраслевая торговля', INDEX, 'Индекс Грубеля-Ллойда с миром от 0 до 1: какая часть торговли это встречный обмен похожими товарами.', { step: 'на 0,1', size: 0.1 }),
  baci('cnx', 'Доля Китая в экспорте', INDEX, 'Какая часть экспорта страны уходит в Китай, от 0 до 1.', { step: 'на 10 процентных пунктов', size: 0.1, unit: 'доля' }),
  baci('cnm', 'Доля Китая в импорте', INDEX, 'Какая часть импорта страны приходит из Китая, от 0 до 1.', { step: 'на 10 процентных пунктов', size: 0.1, unit: 'доля' }),
  baci('rux', 'Доля России в экспорте', INDEX, 'Какая часть экспорта страны уходит в Россию, от 0 до 1.', { step: 'на 10 процентных пунктов', size: 0.1, unit: 'доля' }),
  baci('rum', 'Доля России в импорте', INDEX, 'Какая часть импорта страны приходит из России, от 0 до 1.', { step: 'на 10 процентных пунктов', size: 0.1, unit: 'доля' }),

  wb('NY.GDP.MKTP.CD', 'gdp', 'ВВП', ECON, 'ВВП в текущих долларах.', { unit: '$', log: true }),
  wb('NY.GDP.MKTP.KD', 'gdp_real', 'ВВП в постоянных ценах', ECON, 'ВВП в долларах 2015 года.', { unit: '$ 2015', log: true }),
  wb('NY.GDP.PCAP.CD', 'gdppc', 'ВВП на душу населения', ECON, 'ВВП на жителя в текущих долларах.', { unit: '$', log: true }),
  wb('NY.GDP.PCAP.PP.KD', 'gdppc_ppp', 'ВВП на душу по ППС', ECON, 'ВВП на жителя по паритету покупательной способности, доллары 2021 года.', { unit: '$ ППС', log: true }),
  wb('NY.GDP.MKTP.KD.ZG', 'growth', 'Рост ВВП', ECON, 'Прирост реального ВВП за год.', { unit: '%', step: PP }),
  wb('NY.GDP.PCAP.KD.ZG', 'growth_pc', 'Рост ВВП на душу', ECON, 'Прирост реального ВВП на жителя за год.', { unit: '%', step: PP }),
  wb('NE.GDI.FTOT.ZS', 'invest', 'Инвестиции', ECON, 'Валовое накопление основного капитала к ВВП.', { unit: '% ВВП', step: PP }),
  wb('NE.CON.GOVT.ZS', 'gov', 'Государственное потребление', ECON, 'Расходы государства на конечное потребление к ВВП.', { unit: '% ВВП', step: PP }),
  wb('NY.GDP.TOTL.RT.ZS', 'rents', 'Природная рента', ECON, 'Рента от нефти, газа, угля, минералов и леса к ВВП.', { unit: '% ВВП', step: PP }),
  wb('BX.KLT.DINV.WD.GD.ZS', 'fdi', 'Прямые иностранные инвестиции', ECON, 'Чистый приток прямых иностранных инвестиций к ВВП.', { unit: '% ВВП', step: PP }),

  wb('SP.POP.TOTL', 'pop', 'Население', PEOPLE, 'Число жителей.', { unit: 'чел.', log: true }),
  wb('SP.URB.TOTL.IN.ZS', 'urban', 'Городское население', PEOPLE, 'Доля горожан.', { unit: '%', step: PP }),
  wb('SL.TLF.TOTL.IN', 'labour', 'Рабочая сила', PEOPLE, 'Занятые и безработные вместе.', { unit: 'чел.', log: true }),
  wb('SL.UEM.TOTL.ZS', 'unemp', 'Безработица', PEOPLE, 'Доля безработных в рабочей силе, оценка МОТ.', { unit: '%', step: PP }),
  wb('SE.TER.ENRR', 'tertiary', 'Охват высшим образованием', PEOPLE, 'Все студенты к числу жителей того возраста, в котором обычно учатся в вузе. Студенты бывают и старше, поэтому бывает больше 100 %.', { unit: '%', step: PP }),

  wb('TX.VAL.MRCH.CD.WT', 'x_wto', 'Экспорт товаров (ВТО)', FOREIGN, 'Экспорт товаров в текущих долларах с 1990 года, оценка ВТО.', { unit: '$', log: true }),
  wb('TM.VAL.MRCH.CD.WT', 'm_wto', 'Импорт товаров (ВТО)', FOREIGN, 'Импорт товаров в текущих долларах с 1990 года, оценка ВТО.', { unit: '$', log: true }),
  wb('NE.TRD.GNFS.ZS', 'open', 'Открытость экономики', FOREIGN, 'Экспорт плюс импорт товаров и услуг к ВВП.', { unit: '% ВВП', step: PP }),
  wb('NE.EXP.GNFS.ZS', 'exp_gdp', 'Экспорт к ВВП', FOREIGN, 'Экспорт товаров и услуг к ВВП.', { unit: '% ВВП', step: PP }),
  wb('NE.IMP.GNFS.ZS', 'imp_gdp', 'Импорт к ВВП', FOREIGN, 'Импорт товаров и услуг к ВВП.', { unit: '% ВВП', step: PP }),
  wb('TX.VAL.FUEL.ZS.UN', 'fuel_exp', 'Топливо в экспорте', FOREIGN, 'Доля топлива в экспорте товаров.', { unit: '%', step: PP }),
  wb('TX.VAL.TECH.MF.ZS', 'hitech', 'Высокие технологии в экспорте', FOREIGN, 'Доля высокотехнологичных товаров в экспорте обработанной продукции.', { unit: '%', step: PP }),
  wb('TM.TAX.MRCH.WM.AR.ZS', 'tariff_w', 'Импортный тариф, средневзвешенный', FOREIGN, 'Средняя применяемая ставка с весами по импорту. Годы с ошибками источника убраны, в том числе 2019 у всех, кроме Гонконга и Макао, где пошлин не берут.', { unit: '%', step: PP }),
  wb('TM.TAX.MRCH.SM.AR.ZS', 'tariff_s', 'Импортный тариф, простое среднее', FOREIGN, 'Средняя применяемая ставка без весов. Годы с ошибками источника убраны, в том числе 2019 у всех, кроме Гонконга и Макао, где пошлин не берут.', { unit: '%', step: PP }),
  wb('TM.TAX.MRCH.WM.FN.ZS', 'tariff_mfn_w', 'Тариф без льгот, средневзвешенный', FOREIGN, 'Ставка для всех членов ВТО (РНБ) с весами по импорту. 2019 год убран у всех, кроме Гонконга и Макао, где пошлин не берут: в источнике ошибка.', { unit: '%', step: PP }),
  wb('TM.TAX.MRCH.SM.FN.ZS', 'tariff_mfn_s', 'Тариф без льгот, простое среднее', FOREIGN, 'Ставка для всех членов ВТО (РНБ) без весов. 2019 год убран у всех, кроме Гонконга и Макао, где пошлин не берут: в источнике ошибка.', { unit: '%', step: PP }),
  wb('TT.PRI.MRCH.XD.WD', 'tot', 'Условия торговли', FOREIGN, 'Цены экспорта к ценам импорта, 2015 год равен 100.', { log: true }),

  wb('FP.CPI.TOTL.ZG', 'infl', 'Инфляция', PRICES, 'Прирост потребительских цен за год.', { unit: '%', step: PP }),
  wb('NY.GDP.DEFL.KD.ZG', 'defl', 'Дефлятор ВВП', PRICES, 'Прирост цен в экономике за год.', { unit: '%', step: PP }),
  wb('PX.REX.REER', 'reer', 'Реальный эффективный курс', PRICES, 'Курс к валютам партнёров с поправкой на цены, 2010 год равен 100. Есть примерно по 90 странам.', { log: true }),
  wb('PA.NUS.FCRF', 'fx', 'Курс к доллару', PRICES, 'Единиц национальной валюты за доллар, в среднем за год.', { log: true }),
  wb('FS.AST.PRVT.GD.ZS', 'credit', 'Кредит частному сектору', PRICES, 'Кредиты компаниям и людям к ВВП.', { unit: '% ВВП', step: PP }),

  wb('NV.IND.MANF.ZS', 'manuf', 'Обрабатывающая промышленность', MADE, 'Добавленная стоимость обработки к ВВП.', { unit: '% ВВП', step: PP }),
  wb('NV.AGR.TOTL.ZS', 'agri', 'Сельское хозяйство', MADE, 'Добавленная стоимость сельского, лесного и рыбного хозяйства к ВВП.', { unit: '% ВВП', step: PP }),

  wb('IT.NET.USER.ZS', 'internet', 'Пользователи интернета', RULES, 'Доля жителей, которые пользуются интернетом.', { unit: '%', step: PP }),
  wb('GB.XPD.RSDV.GD.ZS', 'rnd', 'Расходы на исследования', RULES, 'Расходы на исследования и разработки к ВВП.', { unit: '% ВВП', step: PP }),
  wb('LP.LPI.OVRL.XQ', 'lpi', 'Качество логистики (LPI)', RULES, 'Индекс эффективности логистики от 1 до 5. Публикуется раз в несколько лет.', { step: 'на 1 балл' }),
  wb('GOV_WGI_RL.EST', 'rule', 'Верховенство права', RULES, 'Оценка примерно от −2,5 до 2,5.', { step: 'на 1 балл' }),
  wb('GOV_WGI_GE.EST', 'goveff', 'Эффективность управления', RULES, 'Оценка примерно от −2,5 до 2,5.', { step: 'на 1 балл' }),
  wb('GOV_WGI_PV.EST', 'stable', 'Политическая стабильность', RULES, 'Оценка примерно от −2,5 до 2,5.', { step: 'на 1 балл' }),

  { id: 'trend', code: 'trend', label: 'Время', group: TIME, what: 'Номер года: общий для всех стран линейный тренд.', source: 'wb', step: 'на 1 год' },
  { id: 'event', code: 'event', label: 'Событие', group: TIME, what: 'Единица для выбранных стран начиная с года события.', source: 'baci', dummy: true, when: 'После события у выбранных стран' },
];

/** Месячные ряды берём из общего словаря, чтобы подписи в моделях и в блоках данных совпадали. */
const SHORT: Record<string, string> = { 'cbr.x': 'exports', 'cbr.m': 'imports', 'cbr.b': 'balance', key: 'key_rate' };
const SERIES: Variable[] = [
  ...SERIES_INFO.map((s): Variable => {
    const percent = s.unit.k === 'percent';
    return {
      id: s.id,
      code: SHORT[s.id] ?? s.id.replace(/\W/g, '_').toLowerCase(),
      label: s.label,
      group: s.group,
      what: s.what,
      source: s.source,
      unit: s.unit.k === 'money' ? 'тыс. $' : percent ? '%' : s.unit.label,
      log: !percent && s.id !== 'cbr.b',
      outcome: true,
      ...(percent ? { step: PP } : {}),
    };
  }),
  { id: 'season', code: 'season', label: 'Сезонность', group: TIME, what: 'Одиннадцать переменных по месяцам: убирают обычные для времени года подъёмы и спады.', source: 'cbr', dummy: true },
  { id: 'trend', code: 'trend', label: 'Время', group: TIME, what: 'Номер месяца: линейный тренд.', source: 'cbr', step: 'на 1 месяц' },
  { id: 'month', code: 'month', label: 'Отдельный месяц', group: TIME, what: 'Единица только в одном выбранном месяце. Так необычный месяц не влияет на остальные коэффициенты.', source: 'cbr', dummy: true },
  { id: 'event', code: 'event', label: 'Событие', group: TIME, what: 'Единица начиная с месяца события: сдвиг уровня.', source: 'cbr', dummy: true, when: 'После события' },
];

export const VARS: Record<DataKind, Variable[]> = { pairs: PAIRS, panel: PANEL, series: SERIES };

const BY_ID: Record<DataKind, Map<string, Variable>> = {
  pairs: new Map(PAIRS.map((v) => [v.id, v])),
  panel: new Map(PANEL.map((v) => [v.id, v])),
  series: new Map(SERIES.map((v) => [v.id, v])),
};

/** «month.2022-03»: единица только в марте 2022 года */
export const oneMonth = (id: string): string | undefined => /^month\.(\d{4}-\d{2})$/.exec(id)?.[1];

export function variable(data: DataKind, id: string): Variable {
  const month = data === 'series' ? oneMonth(id) : undefined;
  if (month) return { ...BY_ID.series.get('month')!, id, code: `m${month.replace('-', '_')}`, label: `${capital(period(month, true))}${NBSP}года`, sym: ['D', period(month)] };
  const v = BY_ID[data].get(id);
  if (!v) throw new Error(`В наборе нет переменной ${id}`);
  return v;
}
