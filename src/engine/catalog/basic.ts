import { NBSP } from '../format';
import { frac, id, num, op, paren, sub, sup } from '../formula';
import type { Params } from '../recipe';
import { countryLabel } from '../refs';
import { timesOf } from '../say';
import { doubtFor } from '../unseen';
import { about, ALL, BY, byWord, calc, COUNTRIES, FLOWS, flowOf, goods, LEVEL, macro, mates, minus, ONE_SHEET, PARTNERS, plus, PRODUCTS, r, span, times, total, trade, v, who, whose, YEARS } from './build';
import { pct } from './complex/common';
import { several } from './several';
import type { Indicator } from './types';

const GDP = 'NY.GDP.MKTP.CD';
const NOMINAL = 'ВВП переведён в доллары по рыночному курсу. После девальвации он падает сильнее, чем производство, и все отношения к нему подскакивают.';
const MIXED = 'ВВП это добавленная стоимость вместе с услугами, а торговля считается по полной стоимости товаров. Поэтому отношение показывает масштаб, а не точную долю.';
const other = (p: Params) => p.partner ?? 'CHN';

/** Показатели Всемирного банка: ими объясняют торговлю и дополняют её в моделях. */
const ECONOMY: [code: string, label: string, what: string][] = [
  [GDP, 'ВВП, доллары', 'Размер экономики в ценах и по курсу каждого года'],
  ['NY.GDP.MKTP.KD.ZG', 'Рост реального ВВП', 'На сколько процентов выросла экономика без учёта цен'],
  ['NY.GDP.PCAP.CD', 'ВВП на человека, доллары', 'По рыночному курсу'],
  ['NY.GDP.PCAP.PP.KD', 'ВВП на человека по ППС', 'С поправкой на разницу цен между странами: так сравнивают уровень жизни'],
  ['SP.POP.TOTL', 'Население', 'Сколько людей живёт в стране'],
  ['FP.CPI.TOTL.ZG', 'Инфляция', 'Рост потребительских цен за год'],
  ['PA.NUS.FCRF', 'Курс к доллару', 'Сколько единиц национальной валюты стоит доллар в среднем за год'],
  ['PX.REX.REER', 'Реальный эффективный курс', 'Курс к валютам партнёров с поправкой на инфляцию. Рост значит, что товары страны подорожали для других'],
  ['SL.UEM.TOTL.ZS', 'Безработица', 'По методике МОТ, в процентах рабочей силы'],
  ['NE.GDI.FTOT.ZS', 'Вложения в основной капитал', 'Стройки, машины и оборудование, в процентах от ВВП'],
  ['BX.KLT.DINV.WD.GD.ZS', 'Приток прямых инвестиций', 'Вложения иностранных компаний, в процентах от ВВП'],
  ['NE.TRD.GNFS.ZS', 'Торговля товарами и услугами', 'Экспорт и импорт вместе с услугами, в процентах от ВВП'],
  ['NV.IND.MANF.ZS', 'Обрабатывающая промышленность', 'Её доля в ВВП'],
  ['NV.AGR.TOTL.ZS', 'Сельское хозяйство', 'Его доля в ВВП вместе с лесом и рыбой'],
  ['NY.GDP.TOTL.RT.ZS', 'Природная рента', 'Доход от нефти, газа, угля, руд и леса, в процентах от ВВП'],
  ['GB.XPD.RSDV.GD.ZS', 'Расходы на исследования', 'В процентах от ВВП'],
  ['LP.LPI.OVRL.XQ', 'Качество логистики (LPI)', 'Оценка Всемирного банка от 1 до 5'],
];
const economy = (p: Params) => ECONOMY.find(([code]) => code === p.variant) ?? ECONOMY[0];

const SHIFT = {
  linear: { name: 'Линейный коэффициент структурных сдвигов', expr: 'СУММА(МОДУЛЬ(S - Z))/2', unit: { k: 'share' } },
  gatev: { name: 'Индекс Гатева', expr: 'КОРЕНЬ(СУММА((S - Z)^2)/(СУММА(S^2) + СУММА(Z^2)))', unit: { k: 'num', digits: 3 } },
  ryabtsev: { name: 'Индекс Рябцева', expr: 'КОРЕНЬ(СУММА((S - Z)^2)/СУММА((S + Z)^2))', unit: { k: 'num', digits: 3 } },
} as const;
const shiftOf = (p: Params) => SHIFT[(p.variant ?? 'linear') as keyof typeof SHIFT] ?? SHIFT.linear;

const POWER = { low: 5, mid: 8, high: 10 } as const;
const sigma = (p: Params) => POWER[(p.variant ?? 'mid') as keyof typeof POWER] ?? POWER.mid;

/** Простые показатели из учебников: место на рынке, вес торговли в экономике, скорость и устойчивость. */
export const BASIC_INDICATORS: Indicator[] = [
  {
    id: 'leaders',
    group: 'flows',
    name: 'Крупнейшие экспортёры и импортёры',
    short: 'Какие страны больше всех продают или покупают товар в мире',
    aka: ['рейтинг стран', 'топ экспортёров', 'топ импортёров', 'мировой рынок товара', 'крупнейшие поставщики', 'крупнейшие покупатели', 'top exporters', 'top importers', 'leading exporters'],
    what: 'Список стран по величине экспорта или импорта. Можно взять весь мировой рынок, группу товаров или одну позицию, например пшеницу.',
    when: 'С этого начинают разбор любого рынка: кто на нём главный и какое место занимает нужная страна.',
    limits: ['Перепродажа чужого товара тоже входит в экспорт: из-за неё Нидерланды, Гонконг и ОАЭ стоят в списке выше, чем их собственное производство. Чистый транзит, когда товар только проезжает страну, статистика торговли не считает.', 'Стоимость зависит от цены. У продавца дорогой марки место выше при том же количестве.'],
    refs: ['wits', 'gaulier2010'],
    formula: r(v('X', 'ik'), op('='), total('j', v('x', 'ijk'))),
    where: [['x_ijk', 'поставки товара k из страны i в страну j'], ['X_ik', 'весь экспорт товара k из страны i, для импорта складываются поставщики']],
    controls: [FLOWS('x', 'm'), YEARS, PRODUCTS, { k: 'variant', step: 'calc', label: 'Что показать', options: [{ id: 'usd', label: 'доллары', what: 'Стоимость поставок' }, { id: 'share', label: 'доля рынка', what: 'Какая часть мировой торговли приходится на страну' }] }],
    defaults: { countries: [], years: [2024, 2024], flow: 'x', products: ['1001'], variant: 'usd' },
    chart: 'bar',
    sources: ['baci'],
    title: (p) => `${p.variant === 'share' ? `Доли мирового рынка, ${p.flow === 'm' ? 'импортёры' : 'экспортёры'}` : `Крупнейшие ${p.flow === 'm' ? 'импортёры' : 'экспортёры'}`}${about(p)}, ${span(p)}`,
    // Мировой импорт по странам, откуда он идёт, это и есть экспорт каждой страны
    sheet: (p) => ({ countries: [], years: p.years, blocks: [trade('A', { who: 'world', flow: p.flow === 'm' ? 'x' : 'm', by: 'partner', ...goods(p) })], expr: p.variant === 'share' ? 'ДОЛЯ(A)' : 'A' }),
  },
  {
    id: 'balance-gdp',
    group: 'flows',
    name: 'Торговый баланс к ВВП',
    short: 'Насколько велики излишек или дефицит торговли для экономики',
    aka: ['сальдо к ВВП', 'торговое сальдо', 'дефицит торговли', 'профицит', 'trade balance to gdp', 'trade deficit'],
    what: 'Экспорт минус импорт в процентах от ВВП. Плюс: страна продаёт больше, чем покупает, минус: наоборот.',
    when: 'Когда нужно сравнить дефицит или излишек у стран разного размера. Обычная переменная в работах о курсе и внешнем долге.',
    limits: ['Услуги, переводы и доходы от капитала сюда не входят. У стран с большими переводами мигрантов дефицит товаров может быть огромным и при этом устойчивым.', NOMINAL],
    refs: ['wits', 'practical2012'],
    formula: r(v('TB', 'i'), op('='), frac(r(v('X', 'i'), minus, v('M', 'i')), v('GDP', 'i')), times, num('100')),
    where: [['X_i, M_i', 'экспорт и импорт товаров'], ['GDP_i', 'ВВП в текущих долларах, Всемирный банк']],
    controls: [COUNTRIES('Страны', 12), YEARS, PARTNERS, PRODUCTS],
    defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM', 'CHN'], years: ALL },
    chart: 'line',
    sources: ['baci', 'wb'],
    title: (p) => `Торговый баланс к ВВП: ${who(p)}${about(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [trade('X', { flow: 'x', ...mates(p), ...goods(p) }), trade('M', { flow: 'm', ...mates(p), ...goods(p) }), macro('G', GDP)], expr: '(X - M)/G', unit: { k: 'share' } }),
  },
  {
    id: 'import-penetration',
    group: 'flows',
    name: 'Доля импорта на внутреннем рынке',
    short: 'Насколько велик ввоз товаров рядом с внутренним спросом',
    aka: ['проникновение импорта', 'импортозависимость', 'import penetration', 'import penetration ratio', 'импортозамещение', 'внутреннее потребление'],
    what: 'Импорт, делённый на приближённый внутренний спрос: ВВП без экспорта товаров и вместе с импортом товаров. Торговлю услугами такая оценка не учитывает.',
    when: 'Когда спрашивают, насколько страна живёт на ввозе и заменяет ли она его своим производством. В отличие от импортной квоты, экспорт здесь не мешает.',
    limits: [MIXED, 'Знаменатель это оценка, а не все расходы страны. Там, где много торгуют услугами, разница большая, например у Люксембурга.', 'Высокая доля не всегда слабость: часть ввоза идёт на детали для своего же экспорта.', NOMINAL],
    refs: ['mikic2007'],
    formula: r(v('MP', 'i'), op('='), frac(v('M', 'i'), r(v('GDP', 'i'), minus, v('X', 'i'), plus, v('M', 'i'))), times, num('100')),
    where: [['X_i, M_i', 'экспорт и импорт товаров. Если выбраны партнёры, в числителе ввоз только от них'], ['GDP_i', 'ВВП в текущих долларах, Всемирный банк']],
    controls: [COUNTRIES('Страны', 12), YEARS, PARTNERS],
    defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM', 'CHN'], years: ALL },
    chart: 'line',
    sources: ['baci', 'wb'],
    title: (p) => `Доля импорта на внутреннем рынке: ${who(p)}`,
    sheet: (p) => {
      const picked = !!(p.partners?.length || p.exceptPartners?.length);
      return {
        countries: p.countries,
        years: p.years,
        blocks: [...(picked ? [trade('A', { flow: 'm', ...mates(p) })] : []), trade('M', { flow: 'm' }), trade('X', { flow: 'x' }), macro('G', GDP)],
        expr: `${picked ? 'A' : 'M'}/(G - X + M)`,
        unit: { k: 'share' },
      };
    },
  },
  {
    id: 'income-response',
    group: 'flows',
    name: 'Эластичность торговли по ВВП',
    short: 'Растёт ли торговля быстрее экономики',
    aka: ['коэффициент опережения', 'эластичность импорта по доходу', 'предельная склонность к импорту', 'trade elasticity', 'income elasticity of imports', 'marginal propensity to import', 'эластичность экспорта'],
    what: 'Сравнивает изменение торговли с изменением ВВП. Больше единицы: торговля меняется сильнее экономики, меньше единицы: слабее. Направление надо смотреть отдельно: если упали и торговля, и ВВП, число тоже положительное.',
    when: 'Когда спорят, открывается экономика или закрывается, и когда нужно прикинуть, сколько импорта потянет за собой рост доходов.',
    limits: [
      'Это отношение двух темпов, а не оценка причинной связи. Для неё нужна модель, где учтены цены и курс.',
      'Если ВВП в долларах менялся меньше чем на 1 % в год, эластичность и склонность не считаются: деление на число около нуля дало бы бессмыслицу. Так выходит у России за 2012–2024 годы.',
      'Торговля и ВВП взяты в текущих долларах: общий рост цен и курс входят в оба темпа.',
    'В работе Константинеску, Маттоо и Руты эластичность берут из модели коррекции ошибок и считают по объёмам торговли, а не по долларам. Поэтому числа здесь и там сравнивать нельзя.',
    ],
    refs: ['constantinescu2020', 'mikic2007'],
    formula: r(id('E'), op('='), frac(r(id('ln'), paren(frac(v('T', '1'), v('T', '0')))), r(id('ln'), paren(frac(v('GDP', '1'), v('GDP', '0')))))),
    where: [['T_0, T_1', 'торговля в первом и последнем году'], ['GDP_0, GDP_1', 'ВВП в те же годы'], ['по годам', 'темп роста торговли делится на темп роста ВВП за тот же год'], ['склонность', 'прирост импорта делится на прирост ВВП']],
    controls: [
      COUNTRIES('Страны', 12),
      FLOWS('m', 'x', 'turnover'),
      { k: 'years', step: 'filter', min: 2 },
      {
        k: 'variant',
        step: 'calc',
        label: 'Что считать',
        options: [
          { id: 'elastic', label: 'эластичность за период', what: 'На сколько процентов меняется торговля, когда ВВП меняется на один процент' },
          { id: 'lead', label: 'коэффициент опережения по годам', what: 'Во сколько раз торговля выросла сильнее, чем ВВП, за каждый год' },
          { id: 'marginal', label: 'предельная склонность', what: 'Сколько долларов торговли пришлось на каждый новый доллар ВВП' },
        ],
      },
    ],
    defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM', 'CHN'], years: [2016, 2024], flow: 'm', variant: 'elastic' },
    bandsFor: (p) => (p.variant === 'marginal' ? undefined : [{ from: 0, to: 1, label: 'меняется слабее ВВП' }, { from: 1, to: 1e9, label: 'меняется сильнее ВВП' }]),
    chart: 'bar',
    sources: ['baci', 'wb'],
    title: (p) => `${p.variant === 'lead' ? 'Коэффициент опережения' : p.variant === 'marginal' ? 'Предельная склонность к торговле' : 'Эластичность по ВВП'}, ${flowOf(p).n}: ${who(p)}, ${span(p)}`,
    sheet: (p) => {
      const [a, b] = p.years;
      const lead = p.variant === 'lead';
      const gain = (x: string) => (p.variant === 'marginal' ? `СУММА_ЗА(${x}; ${b}; ${b}) - СУММА_ЗА(${x}; ${a}; ${a})` : `LN(1 + CAGR(${x}; ${a}; ${b})/100)`);
      return {
        countries: p.countries,
        years: p.years,
        blocks: [
          trade('A', { flow: p.flow }),
          macro('G', GDP),
          ...(lead ? [] : [calc('T', gain('A'), 'изменение торговли'), calc('D', gain('G'), 'изменение ВВП')]),
        ],
        // На почти неизменный ВВП не делим: ноль в знаменателе оставляет пропуск вместо огромного числа
        expr: lead ? '(A/ЛАГ(A))/(G/ЛАГ(G))' : `T/ЕСЛИ(МОДУЛЬ(CAGR(G; ${a}; ${b})) < 1; 0; D)`,
        unit: { k: 'num', digits: 2 },
      };
    },
  },
  {
    id: 'instability',
    group: 'flows',
    name: 'Колебания торговли',
    short: 'Насколько ровно растёт торговля: разброс годовых темпов',
    aka: ['нестабильность экспорта', 'волатильность', 'устойчивость торговли', 'стандартное отклонение темпов', 'export instability', 'export volatility'],
    what: 'Стандартное отклонение годовых темпов роста. У ровного потока число маленькое, у потока со взлётами и провалами большое.',
    when: 'Когда важен не средний рост, а риск: зависимость от сырья или от одного рынка обычно видна как раз в колебаниях.',
    limits: ['Рост и падение считаются одинаково: быстрый, но неровный подъём тоже даёт большое число.', 'Год без торговли пропускается, поэтому для мелких потоков показатель ненадёжен.', 'По стоимости видны колебания цен и количества вместе.'],
    refs: ['cariolle2015'],
    formula: r(id('V'), op('='), num('100'), times, { t: 'text', v: 'станд. отклонение ' }, paren(id('ln'), v('X', 't'), minus, id('ln'), sub(id('X'), r(id('t'), minus, num('1'))))),
    where: [['X_t', 'торговля в году t'], ['V', 'в процентах: примерно на столько темп обычно отходит от среднего']],
    controls: [COUNTRIES('Страны', 12), FLOWS('x', 'm', 'turnover'), BY('Как показать', 'total', 'product'), { k: 'years', step: 'filter', min: 4 }, PARTNERS, PRODUCTS],
    defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM', 'AZE', 'CHN'], years: ALL, flow: 'x', by: 'total' },
    chart: 'bar',
    sources: ['baci'],
    title: (p) => `Колебания ${flowOf(p).g}${byWord(p)}: ${who(p)}${about(p)}, ${span(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [trade('A', { flow: p.flow, by: p.by, level: 2, ...mates(p), ...goods(p) })], expr: 'СТОТКЛ_ЗА(РАЗНОСТЬ(LN(A)))*100', unit: { k: 'percent' } }),
  },
  {
    id: 'shift',
    group: 'structure',
    name: 'Структурные сдвиги',
    short: 'Насколько состав торговли изменился по сравнению с базовым годом',
    aka: ['индекс структурных сдвигов', 'индекс Гатева', 'индекс Рябцева', 'коэффициент структурных различий', 'линейный коэффициент', 'индекс Лоуренса', 'structural change index', 'разворот на восток', 'перестройка торговли'],
    what: 'Сравнивает доли партнёров или товаров с базовым годом. Ноль: состав прежний. Линейный коэффициент 20 % значит, что пятая часть торговли сменила партнёра или товар.',
    when: 'Когда нужно одним числом сказать, сильно ли перестроилась торговля после кризиса, санкций или вступления в союз.',
    limits: ['Показатель не говорит, куда ушла торговля: это видно в структуре.', 'Чем подробнее товары, тем больше сдвиг. Сравнивайте расчёты на одном уровне.', 'Доли считаются по стоимости: подорожавшая нефть тоже выглядит как сдвиг.', 'По партнёрам: страна, о торговле с которой нет данных за один из двух годов, в сравнение не входит. У Беларуси так выпадает Россия. По товарам её торговля остаётся в том году, за который известна, поэтому рядом показан расчёт без неё.', 'Шкала для индекса Рябцева условная, её предложили экономисты, а не статистический тест.'],
    refs: ['belova2024', 'nasibulin2009'],
    formula: r(id('L'), op('='), frac(num('1'), num('2')), total('k', op('|'), v('s', 'k1'), minus, v('s', 'k0'), op('|'))),
    where: [['s_k0, s_k1', 'доля партнёра или товара k в базовом и в текущем году'], ['индекс Гатева', 'корень из Σ(s_k1 − s_k0)², делённой на Σs_k1² + Σs_k0²'], ['индекс Рябцева', 'корень из Σ(s_k1 − s_k0)², делённой на Σ(s_k1 + s_k0)²']],
    controls: [
      COUNTRIES('Страны', 12),
      FLOWS(),
      BY('Состав чего', 'partner', 'product'),
      LEVEL(2, 4),
      YEARS,
      PRODUCTS,
      { k: 'base', step: 'calc', label: 'С каким годом сравнить', min: 2012, max: 2024, inside: true, hint: 'Для этого года сдвиг равен нулю' },
      {
        k: 'variant',
        step: 'calc',
        label: 'Какой индекс',
        options: [
          { id: 'linear', label: 'линейный', what: 'Какая часть торговли сменила место, от 0 до 100 %' },
          { id: 'gatev', label: 'Гатева', what: 'От 0 до 1, сильнее реагирует на крупные сдвиги' },
          { id: 'ryabtsev', label: 'Рябцева', what: 'От 0 до 1, есть шкала оценок' },
        ],
      },
    ],
    defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM'], years: ALL, flow: 'm', by: 'partner', level: 2, base: 2021, variant: 'linear' },
    bandsFor: (p) =>
      p.variant === 'ryabtsev'
        ? [{ from: 0, to: 0.03, label: 'структура та же' }, { from: 0.03, to: 0.07, label: 'весьма низкий сдвиг' }, { from: 0.07, to: 0.15, label: 'низкий' }, { from: 0.15, to: 0.3, label: 'существенный' }, { from: 0.3, to: 0.5, label: 'значительный' }, { from: 0.5, to: 0.7, label: 'весьма значительный' }, { from: 0.7, to: 0.9, label: 'противоположный тип' }, { from: 0.9, to: 1, label: 'полная противоположность' }]
        : undefined,
    chart: 'line',
    sources: ['baci'],
    title: (p) => `${shiftOf(p).name}${byWord(p)}, ${flowOf(p).n}: ${who(p)}${about(p)}, к ${p.base ?? 2021} году`,
    sheet: (p) => ({
      countries: p.countries,
      years: p.years,
      // Партнёр, о торговле с которым один из двух годов молчит, выпадает из обоих: иначе пропуск выглядел бы сдвигом
      blocks: [
        trade('A', { flow: p.flow, by: p.by, level: p.level, ...goods(p) }),
        calc('B', `БАЗА(A; ${p.base ?? 2021})`, 'торговля в базовом году'),
        calc('S', p.by === 'product' ? 'ДОЛЯ(A)' : 'ДОЛЯ(ЕСЛИ(B >= 0; A; B))', 'доля строки'),
        calc('Z', p.by === 'product' ? 'ДОЛЯ(B)' : 'ДОЛЯ(ЕСЛИ(A >= 0; B; A))', 'доля строки в базовом году'),
      ],
      expr: shiftOf(p).expr,
      unit: shiftOf(p).unit,
    }),
  },
  {
    id: 'rca-market',
    group: 'special',
    name: 'Преимущество на рынке партнёра',
    short: 'В чём страна сильнее других продавцов на одном выбранном рынке',
    aka: ['двусторонний RCA', 'региональное сравнительное преимущество', 'bilateral RCA', 'regional RCA', 'сравнительное преимущество на рынке'],
    what: 'Тот же индекс Баласса, но рынок один. Доля товара в поставках страны этому партнёру делится на долю товара во всём ввозе партнёра. Больше единицы: на этом рынке страна сильнее обычного поставщика.',
    when: 'Когда изучают торговлю двух стран: обычный RCA смотрит на весь мир и не замечает, что на соседнем рынке набор товаров другой.',
    limits: ['Высокое число может держаться на льготах, близости или общем языке, а не на низких издержках.', 'Если страна продаёт партнёру мало, одна поставка сильно меняет индекс. Смотрите рядом объём.', 'Шесть знаков есть для стран СНГ и Китая, четыре знака для пар, где хотя бы одна сторона из их числа.'],
    refs: ['balassa1965', 'wits'],
    formula: r(v('RCA', 'ijk'), op('='), frac(frac(v('X', 'ijk'), v('X', 'ij')), frac(v('M', 'jk'), v('M', 'j')))),
    where: [['X_ijk', 'экспорт товара k из страны i в страну j'], ['X_ij', 'весь экспорт из i в j'], ['M_jk', 'весь импорт товара k в страну j'], ['M_j', 'весь импорт страны j']],
    controls: [ONE_SHEET('Кто продаёт', 4), { k: 'partner', step: 'data', label: 'На каком рынке' }, LEVEL(4, 2, 6), YEARS, PRODUCTS],
    defaults: { countries: ['KGZ'], partner: 'RUS', years: ALL, level: 4 },
    bands: [{ from: 0, to: 1, label: 'преимущества нет' }, { from: 1, to: 1e9, label: 'преимущество есть' }],
    chart: 'bar',
    sources: ['baci'],
    title: (p) => `Преимущество ${whose(p)} на рынке ${countryLabel(other(p), 'g')}${about(p)}, ${span(p)}`,
    sheet: (p) => ({
      countries: p.countries.filter((c) => c !== other(p)),
      years: p.years,
      blocks: [
        trade('A', { flow: 'x', partners: [other(p)], by: 'product', level: p.level ?? 4, ...goods(p) }),
        trade('T', { flow: 'x', partners: [other(p)] }),
        trade('W', { who: other(p), flow: 'm', by: 'product', level: p.level ?? 4, ...goods(p) }),
        trade('V', { who: other(p), flow: 'm' }),
      ],
      expr: '(A/T)/(W/V)',
      unit: { k: 'ratio' },
    }),
  },
  {
    id: 'mutual',
    group: 'similarity',
    name: 'Взаимная зависимость двух стран',
    short: 'Кому из двух стран эта торговля важнее',
    aka: ['асимметрия зависимости', 'взаимозависимость', 'mutual dependence', 'asymmetric dependence', 'trade dependence', 'Хиршман'],
    what: 'Две линии. Одна показывает вес партнёра для страны, другая вес страны для партнёра. Чем дальше линии друг от друга, тем неравнее отношения.',
    when: 'Когда обсуждают, у кого сильнее позиция на переговорах или кто больше потеряет от разрыва.',
    limits: ['Доля не говорит, легко ли заменить партнёра: газ по трубе и футболки весят в ней одинаково.', 'Доля в ВВП считается по текущему курсу и зависит от девальваций.'],
    refs: ['hirschman1945'],
    formula: r(v('D', 'ij'), op('='), frac(v('T', 'ij'), v('T', 'i')), op(','), { t: 'text', v: ' ' }, v('D', 'ji'), op('='), frac(v('T', 'ij'), v('T', 'j'))),
    where: [['T_ij', 'торговля стран i и j между собой'], ['T_i, T_j', 'вся торговля каждой страны. Если выбран ВВП, вместо неё стоит он']],
    controls: [
      { k: 'countries', step: 'data', label: 'Страна', max: 1, unions: false },
      { k: 'partner', step: 'data', label: 'С кем' },
      YEARS,
      { k: 'variant', step: 'calc', label: 'К чему относить', options: [{ id: 'trade', label: 'ко всей торговле', what: 'Доля друг друга в товарообороте' }, { id: 'gdp', label: 'к ВВП', what: 'Взаимная торговля в процентах от ВВП каждой страны' }] },
    ],
    defaults: { countries: ['RUS'], partner: 'CHN', years: ALL, variant: 'trade' },
    chart: 'line',
    sources: ['baci', 'wb'],
    title: (p) => `Взаимная зависимость: ${countryLabel(p.countries[0])} и ${countryLabel(other(p))}${p.variant === 'gdp' ? ', к ВВП' : ''}`,
    compute: async (store, p) => {
      const line = (a: string, b: string) => ({
        id: a,
        label: p.variant === 'gdp' ? `Для ${countryLabel(a, 'g')}: торговля ${countryLabel(b, 'w')} к ВВП` : `Для ${countryLabel(a, 'g')}: доля ${countryLabel(b, 'g')}`,
        sheet: {
          countries: [a],
          years: p.years,
          blocks: [trade('A', { flow: 'turnover', partners: [b] }), p.variant === 'gdp' ? macro('T', GDP) : trade('T', { flow: 'turnover' })],
          expr: 'A/T',
          unit: { k: 'share' as const },
        },
      });
      const s = await several(store, [line(p.countries[0], other(p)), line(other(p), p.countries[0])]);
      // Пропуск портит знаменатель, всю торговлю страны. Смотрим только годы, о которых говорит текст
      const t = s.table!;
      const w = t.axis.labels.length;
      const known = t.axis.labels.filter((_, n) => t.y[n] > 0 && t.y[w + n] > 0).map(Number);
      const blind = p.variant === 'gdp' || !known.length ? [] : await doubtFor(store, [p.countries[0], other(p)], [known[0], known[known.length - 1]], { flow: 'turnover' });
      return { ...s, blind };
    },
    say({ table: t }, p) {
      if (!t) return [];
      const w = t.axis.labels.length;
      const [a, b] = [t.y.subarray(0, w), t.y.subarray(w)];
      const [i, j] = [p.countries[0], other(p)];
      const whole = (c: string) => (p.variant === 'gdp' ? `ВВП ${countryLabel(c, 'g')}` : `торговли ${countryLabel(c, 'g')}`);
      const at = (n: number) => `${pct(a[n], 1)} ${whole(i)} и ${pct(b[n], 1)} ${whole(j)}`;
      const known = [...t.axis.labels.keys()].filter((n) => a[n] > 0 && b[n] > 0);
      if (!known.length) return [];
      const [first, last] = [known[0], known[known.length - 1]];
      const [big, small] = a[last] >= b[last] ? [i, j] : [j, i];
      const ratio = Math.max(a[last], b[last]) / Math.min(a[last], b[last]);
      return [
        `Торговля друг с другом в ${t.axis.labels[last]}${NBSP}году это ${at(last)}.`,
        ratio < 1.05 ? 'Для обеих стран она весит почти одинаково.' : `Для ${countryLabel(big, 'g')} она весит в ${timesOf(ratio)} больше, чем для ${countryLabel(small, 'g')}.`,
        ...(first < last ? [`В ${t.axis.labels[first]}${NBSP}году было ${at(first)}.`] : []),
      ];
    },
  },
  {
    id: 'potential',
    group: 'similarity',
    name: 'Торговый потенциал по товарам',
    short: 'Что страна могла бы продать партнёру: он это покупает, она это вывозит',
    aka: ['indicative trade potential', 'trade potential', 'экспортный потенциал', 'неиспользованный потенциал', 'ITC', 'Trade Map', 'перспективные товары'],
    what: 'По каждому товару берётся меньшее из двух: весь экспорт страны и весь импорт партнёра. Из него вычитается то, что она уже поставляет. Остаток это верхняя граница, до которой поставки могли бы вырасти.',
    when: 'Первый отбор товаров для выхода на рынок. Так же считает потенциал Trade Map Центра международной торговли.',
    limits: ['Это потолок, а не прогноз. Чтобы его достичь, страна должна либо отдать партнёру весь свой экспорт товара, либо занять весь его импорт, смотря что меньше.', 'Пошлины, расстояние, качество и действующие контракты не учитываются.', 'Внутри одного кода лежат разные товары: партнёр может покупать не то, что страна производит. Проверьте на шести знаках.'],
    refs: ['itcmap2014'],
    formula: r(v('P', 'ijk'), op('='), id('min'), paren(v('X', 'ik'), op(','), v('M', 'jk')), minus, v('X', 'ijk')),
    where: [['X_ik', 'весь экспорт товара k из страны i'], ['M_jk', 'весь импорт товара k в страну j'], ['X_ijk', 'сколько i уже продаёт j']],
    controls: [ONE_SHEET('Кто продаёт', 1), { k: 'partner', step: 'data', label: 'Кому' }, LEVEL(4, 6, 2), YEARS, PRODUCTS],
    defaults: { countries: ['KAZ'], partner: 'CHN', years: ALL, level: 4 },
    chart: 'bar',
    sources: ['baci'],
    title: (p) => `Торговый потенциал: экспорт ${whose(p)} ${countryLabel(other(p), 'to')}${about(p)}, ${span(p)}`,
    sheet: (p) => ({
      countries: p.countries,
      years: p.years,
      blocks: [
        trade('X', { flow: 'x', by: 'product', level: p.level ?? 4, ...goods(p) }),
        trade('M', { who: other(p), flow: 'm', by: 'product', level: p.level ?? 4, ...goods(p) }),
        trade('A', { flow: 'x', partners: [other(p)], by: 'product', level: p.level ?? 4, ...goods(p) }),
      ],
      expr: 'ЕСЛИ(X < M; X; M) - A',
    }),
  },
  {
    id: 'trade-costs',
    group: 'similarity',
    name: 'Издержки торговли (Новы)',
    short: 'Насколько две страны отделены друг от друга, если перевести все барьеры в пошлину',
    aka: ['trade costs', 'tariff equivalent', 'Novy', 'Новый', 'торговые издержки', 'тарифный эквивалент', 'барьеры в торговле', 'iceberg costs'],
    what: 'Все препятствия вместе: расстояние, пошлины, границы, язык, стандарты. Число 100 % значит, что торговать друг с другом вдвое дороже, чем внутри страны.',
    when: 'Когда надо увидеть, сближаются ли страны, не собирая данные о каждом барьере. Показатель выводится из гравитационной модели и строится прямо по торговле.',
    limits: [
      'Внутренняя торговля оценена как ВВП минус экспорт товаров. Новы берёт выпуск товаров, но для стран СНГ таких рядов нет, поэтому сравнивайте изменения, а не сами уровни.',
      'Уровень сильно зависит от σ, то есть от того, как легко заменить товар одной страны товаром другой. Динамика от неё почти не зависит.',
      'Если товарный экспорт страны больше её ВВП, внутренняя торговля отрицательна и показатель не считается.',
      'Это среднее по двум направлениям: чьи барьеры выше, он не говорит.',
    ],
    refs: ['novy2013'],
    formula: r(v('τ', 'ij'), op('='), sup(paren(frac(r(v('x', 'ii'), v('x', 'jj')), r(v('x', 'ij'), v('x', 'ji')))), frac(num('1'), r(num('2'), paren(id('σ'), minus, num('1'))))), minus, num('1')),
    where: [['x_ij, x_ji', 'экспорт из i в j и обратно'], ['x_ii, x_jj', 'внутренняя торговля: ВВП минус весь экспорт товаров'], ['σ', 'эластичность замещения, обычно от 5 до 10']],
    controls: [
      ONE_SHEET('Страны', 11),
      { k: 'partner', step: 'data', label: 'С кем' },
      YEARS,
      { k: 'variant', step: 'calc', label: 'Эластичность замещения σ', options: [{ id: 'mid', label: '8', what: 'Как у Новы, середина обычных оценок' }, { id: 'low', label: '5', what: 'Товары разных стран заменить трудно' }, { id: 'high', label: '10', what: 'Товары разных стран почти одинаковы' }] },
    ],
    defaults: { countries: ['KAZ', 'KGZ', 'UZB', 'RUS'], partner: 'CHN', years: ALL, variant: 'mid' },
    chart: 'line',
    sources: ['baci', 'wb'],
    title: (p) => `Издержки торговли ${countryLabel(other(p), 'w')}: ${who(p)}`,
    sheet: (p) => ({
      countries: p.countries.filter((c) => c !== other(p)),
      years: p.years,
      blocks: [
        trade('A', { flow: 'x', partners: [other(p)] }),
        trade('B', { flow: 'm', partners: [other(p)] }),
        trade('X', { flow: 'x' }),
        trade('Y', { who: other(p), flow: 'x' }),
        macro('G', GDP),
        macro('H', GDP, other(p)),
        calc('I', 'ЕСЛИ(G > X; G - X; 0)', 'внутренняя торговля страны'),
        calc('J', 'ЕСЛИ(H > Y; H - Y; 0)', 'внутренняя торговля партнёра'),
      ],
      // Ноль под корнем значит, что внутренней торговли не осталось: ответа нет
      expr: `EXP(LN(I*J/(A*B))/${2 * (sigma(p) - 1)}) - 1`,
      unit: { k: 'share', digits: 0 },
    }),
  },
  {
    id: 'macro',
    group: 'money',
    name: 'Экономика страны: ВВП, население, инфляция',
    short: 'Главные показатели Всемирного банка, рядом с которыми читают торговлю',
    aka: ['ВВП', 'GDP', 'население', 'population', 'инфляция', 'inflation', 'курс', 'exchange rate', 'реальный курс', 'REER', 'безработица', 'инвестиции', 'FDI', 'ППС', 'макроэкономика', 'Всемирный банк', 'World Bank', 'WDI', 'подушевой ВВП', 'логистика', 'LPI'],
    what: 'Ряды с 1990 года: размер и рост экономики, доход на человека, население, цены, курс, инвестиции и ещё десяток показателей.',
    when: 'Когда торговлю нужно объяснить или сравнить с размером страны. Эти же ряды стоят в моделях.',
    limits: ['Последний год часто предварительный: Всемирный банк пересматривает ряды.', 'Пропуск значит, что страна не передала данные. Соседними годами он не заполнен.'],
    refs: ['wdi'],
    formula: r(v('Y', 'it')),
    where: [['Y_it', 'значение показателя для страны i в году t']],
    controls: [COUNTRIES('Страны', 12), YEARS, { k: 'variant', step: 'calc', label: 'Показатель', options: ECONOMY.map(([code, label, what]) => ({ id: code, label, what })) }],
    defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM'], years: [1990, 2025], variant: 'NY.GDP.PCAP.PP.KD' },
    chart: 'line',
    sources: ['wb'],
    title: (p) => `${economy(p)[1]}: ${who(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [macro('Y', economy(p)[0])], expr: 'Y' }),
  },
];
