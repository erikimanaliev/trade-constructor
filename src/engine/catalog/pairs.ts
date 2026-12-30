import { eq, frac, id, num, op, paren, row, type F } from '../formula';
import type { Params } from '../recipe';
import { countryLabel } from '../refs';
import { about, ALL, BY, calc, COUNTRIES, FLOWS, goods, LEVEL, minus, plus, PRODUCTS, r, times, total, trade, v, who, whose, YEARS } from './build';
import type { Control, Indicator } from './types';

const abs = (...x: F[]): F => row(op('|'), ...x, op('|'));
const other = (p: Params) => p.partner ?? 'CHN';
/** Партнёр «весь мир» значит, что отбора по партнёрам нет */
const withWho = (p: Params) => (!p.partner || p.partner === 'world' || p.partner === 'all' ? [] : [p.partner]);
const pair = (p: Params) => `${whose(p)}${withWho(p).length ? ` ${countryLabel(withWho(p)[0], 'w')}` : ' со всем миром'}`;
const LEVELS = 'Чем подробнее коды товаров, тем ниже показатель: внутри широкой группы разные товары выглядят одинаковыми. Сравнивайте расчёты только на одном уровне.';

/** Торговля союза с самим собой: отдельная страна здесь не подходит */
const UNIONS: Control = { k: 'countries', step: 'data', label: 'Союзы и группы', max: 8, unions: true, whole: true };

/** Насколько торговля двух стран похожа, дополняет друг друга и крепко ли они связаны. */
const outer = (p: Params) => (p.variant !== 'wits' && p.countries.some((c) => c.startsWith('u:')) ? { exceptPartners: ['this'] } : {});

export const PAIR_INDICATORS: Indicator[] = [
  {
    id: 'fk',
    group: 'similarity',
    name: 'Сходство экспорта (Фингер и Крейнин)',
    short: 'Насколько две страны продают миру одно и то же, от 0 до 100',
    aka: ['Finger-Kreinin', 'export similarity index', 'ESI', 'конкуренция', 'сходство структуры экспорта'],
    what: 'По каждому товару берётся меньшая из двух долей, и всё складывается. 100 значит, что наборы одинаковые, 0 что общих товаров нет.',
    when: 'Когда надо понять, конкуренты ли две страны на мировом рынке, и становятся ли они ближе.',
    limits: ['Сходство набора не доказывает конкуренцию: страны могут продавать одно и то же в разные регионы и по разным ценам.', LEVELS],
    refs: ['finger1979'],
    formula: r(v('S', 'ab'), op('='), num('100'), times, total('k', op('min'), paren(v('s', 'ak'), op(';'), v('s', 'bk')))),
    where: [['s_ak', 'доля товара k в экспорте страны a'], ['s_bk', 'доля товара k в экспорте страны b']],
    controls: [COUNTRIES('Страны', 12), { k: 'partner', step: 'data', label: 'С кем сравнить', unions: true }, LEVEL(4, 6, 2), YEARS, PRODUCTS],
    defaults: { countries: ['KAZ', 'AZE', 'UZB', 'BLR', 'KGZ', 'ARM'], years: ALL, partner: 'RUS', level: 4 },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Сходство экспорта ${whose(p)} с экспортом ${countryLabel(other(p), 'g')}${about(p)}`,
    sheet: (p) => ({
      countries: p.countries.filter((c) => c !== other(p)),
      years: p.years,
      blocks: [trade('A', { flow: 'x', by: 'product', level: p.level ?? 4, ...goods(p) }), trade('B', { who: other(p), flow: 'x', by: 'product', level: p.level ?? 4, ...goods(p) })],
      expr: 'СУММА(МИН(ДОЛЯ(A); ДОЛЯ(B)))*100',
      unit: { k: 'num', digits: 1 },
    }),
  },
  {
    id: 'complementarity',
    group: 'similarity',
    name: 'Взаимодополняемость торговли (Михаэли)',
    short: 'Продаёт ли одна страна то, что покупает другая, от 0 до 100',
    aka: ['trade complementarity index', 'TCI', 'Michaely', 'комплементарность'],
    what: 'Сравнивает структуру экспорта одной страны со структурой импорта другой. 100 значит полное совпадение спроса и предложения.',
    when: 'Когда обсуждают соглашение о свободной торговле или новый рынок: есть ли странам чем торговать.',
    limits: ['Не учитывает расстояние, пошлины и цены: дополняющие друг друга страны могут почти не торговать.', LEVELS],
    refs: ['michaely1996', 'mikic2007', 'wits'],
    formula: r(v('C', 'ij'), op('='), num('100'), times, paren(num('1'), minus, frac(total('k', abs(v('m', 'jk'), minus, v('x', 'ik'))), num('2')))),
    where: [['x_ik', 'доля товара k в экспорте страны i'], ['m_jk', 'доля товара k в импорте страны j']],
    controls: [COUNTRIES('Кто продаёт', 12), { k: 'partner', step: 'data', label: 'Кто покупает', unions: true }, LEVEL(4, 6, 2), YEARS, PRODUCTS],
    defaults: { countries: ['CHN', 'TUR', 'IND', 'KAZ', 'BLR', 'UZB'], years: ALL, partner: 'RUS', level: 4 },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Подходит ли экспорт ${whose(p)} под импорт ${countryLabel(other(p), 'g')}${about(p)}`,
    sheet: (p) => ({
      countries: p.countries.filter((c) => c !== other(p)),
      years: p.years,
      blocks: [trade('X', { flow: 'x', by: 'product', level: p.level ?? 4, ...goods(p) }), trade('M', { who: other(p), flow: 'm', by: 'product', level: p.level ?? 4, ...goods(p) })],
      expr: '(1 - СУММА(МОДУЛЬ(ДОЛЯ(M) - ДОЛЯ(X)))/2)*100',
      unit: { k: 'num', digits: 1 },
    }),
  },
  {
    id: 'intensity',
    group: 'similarity',
    name: 'Интенсивность торговли (TII)',
    short: 'Торгуют ли страны друг с другом больше, чем ожидалось бы по их размеру',
    aka: ['trade intensity index', 'TII', 'Коджима', 'Kojima', 'Brown', 'Drysdale Garnaut', 'плотность торговли'],
    what: 'Доля партнёра в экспорте страны, делённая на долю этого партнёра в мировом импорте. Больше единицы: связаны сильнее, чем в среднем по миру.',
    when: 'Когда надо убрать влияние размера партнёра и увидеть особые связи: соседство, союзы, поворот на другие рынки.',
    limits: ['Показатель растёт и от сокращения торговли с остальными: при санкциях интенсивность с оставшимися партнёрами взлетает.', 'Причины не видны: это может быть соседство, язык, соглашение или вынужденный выбор.'],
    refs: ['brown1949', 'kojima1964', 'drysdale1982', 'wits'],
    formula: r(v('I', 'ij'), op('='), frac(frac(v('X', 'ij'), v('X', 'i')), frac(v('M', 'j'), r(v('M', 'w'), minus, v('M', 'i'))))),
    where: [['X_ij', 'экспорт страны i в страну j'], ['X_i', 'весь экспорт страны i. У союза с поправкой «без самой страны» только вывоз за его пределы, в X_ij тоже'], ['M_j', 'весь импорт страны j. Если это союз, куда входит и страна i, то без её импорта'], ['M_w − M_i', 'мировой импорт без импорта самой страны i: себе она продать не может']],
    formulaFor: (p) =>
      p.variant === 'wits'
        ? {
            formula: r(v('I', 'ij'), op('='), frac(frac(v('X', 'ij'), v('X', 'i')), frac(v('M', 'j'), v('M', 'w')))),
            where: [['X_ij', 'экспорт страны i в страну j'], ['X_i', 'весь экспорт страны i'], ['M_j', 'весь импорт страны j'], ['M_w', 'мировой импорт, вместе с импортом самой страны i']],
          }
        : undefined,
    controls: [COUNTRIES('Кто продаёт', 12), { k: 'partner', step: 'data', label: 'Кто покупает', unions: true }, YEARS, { k: 'variant', step: 'calc', label: 'Как считать мировой рынок', options: [{ id: 'own', label: 'без самой страны', what: 'Поправка Коджимы: страна не продаёт сама себе' }, { id: 'wits', label: 'весь мир', what: 'Как в WITS Всемирного банка' }] }],
    defaults: { countries: ['KAZ', 'KGZ', 'ARM', 'UZB', 'BLR', 'CHN'], years: ALL, partner: 'RUS', variant: 'own' },
    bands: [{ from: 0, to: 1, label: 'слабее обычного' }, { from: 1, to: 1e9, label: 'сильнее обычного' }],
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Интенсивность экспорта ${countryLabel(other(p), 'to')}: ${who(p)}`,
    sheet: (p) => ({
      countries: p.countries.filter((c) => c !== other(p)),
      years: p.years,
      blocks: [
        // У союза с поправкой Коджимы торговля между его странами внутренняя: её нет ни в знаменателе, ни в числителе
        trade('A', { flow: 'x', partners: [other(p)], ...outer(p) }),
        trade('T', { flow: 'x', ...outer(p) }),
        // Продавец может сам входить в группу покупателей: его ввоз из неё убираем, иначе он сравнивался бы и сам с собой
        p.variant === 'wits' ? trade('M', { who: other(p), flow: 'm' }) : trade('M', { who: 'world', flow: 'x', partners: [other(p)], exceptPartners: ['this'] }),
        trade('W', { who: 'world', flow: 'm' }),
        ...(p.variant === 'wits' ? [] : [trade('N', { flow: 'm' })]),
      ],
      expr: p.variant === 'wits' ? '(A/T)/(M/W)' : '(A/T)/(M/(W - N))',
      unit: { k: 'ratio' },
    }),
  },
  {
    id: 'regional-share',
    group: 'similarity',
    name: 'Доля торговли внутри союза',
    short: 'Какая часть торговли союза идёт между его же странами',
    aka: ['intra-regional trade share', 'внутрирегиональная торговля', 'взаимная торговля', 'интеграция', 'size-adjusted regional share', 'intra-regional trade intensity'],
    what: 'Торговля стран союза друг с другом, делённая на всю их торговлю.',
    when: 'Простейшая мера интеграции: так сравнивают ЕАЭС, ЕС и АСЕАН.',
    limits: ['У большого союза доля выше просто потому, что внутри много стран. Для честного сравнения возьмите индекс обращённости внутрь.', 'Россия и Беларусь не сообщают о торговле друг с другом с 2022 года. Для ЕАЭС и СНГ с этого года доля занижена, это пропуск в данных, а не падение торговли.'],
    refs: ['mikic2007', 'iapadre2009'],
    formula: r(v('S', 'r'), op('='), frac(v('T', 'rr'), v('T', 'r')), times, num('100')),
    where: [['T_rr', 'торговля стран союза между собой'], ['T_r', 'вся торговля стран союза']],
    formulaFor: (p) =>
      p.variant === 'sized'
        ? {
            formula: r(v('S', 'r'), op('='), frac(frac(v('T', 'rr'), v('T', 'r')), frac(v('T', 'r'), v('T', 'w')))),
            where: [['T_rr', 'торговля стран союза между собой'], ['T_r', 'вся торговля стран союза'], ['T_w', 'вся мировая торговля']],
          }
        : undefined,
    controls: [UNIONS, FLOWS('x', 'm', 'turnover'), YEARS, PRODUCTS, { k: 'variant', step: 'calc', label: 'Поправка на размер', options: [{ id: 'share', label: 'без поправки', what: 'Обычная доля, от 0 до 100 %' }, { id: 'sized', label: 'с поправкой', what: 'Доля делится на вес союза в мировой торговле: во сколько раз союз важнее для себя, чем для мира' }] }],
    defaults: { countries: ['u:eaeu', 'u:cis', 'u:eu', 'u:asean'], years: ALL, flow: 'x', variant: 'share' },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `${p.variant === 'sized' ? 'Взаимная торговля с поправкой на размер союза' : 'Доля взаимной торговли'}: ${who(p)}${about(p)}`,
    sheet: (p) => ({ countries: p.countries, years: p.years, blocks: [trade('A', { flow: p.flow, partners: ['this'], ...goods(p) }), trade('B', { flow: p.flow, ...goods(p) }), ...(p.variant === 'sized' ? [trade('W', { who: 'world', flow: p.flow, ...goods(p) })] : [])], ...(p.variant === 'sized' ? { expr: '(A/B)/(B/W)', unit: { k: 'ratio' as const } } : { expr: 'ДОЛЯ(A; B)' }) }),
  },
  {
    id: 'introversion',
    group: 'similarity',
    name: 'Обращённость союза внутрь',
    short: 'Торгует ли союз сам с собой больше, чем с миром, с поправкой на размер, от −1 до 1',
    aka: ['symmetric trade introversion index', 'STII', 'Iapadre', 'индекс интроверсии', 'region introversion'],
    what: 'Сравнивает, насколько союз важен для своих стран и для остального мира. Ноль: нейтрально, ближе к 1: замкнут на себя.',
    when: 'Когда надо сравнить интеграцию союзов разного размера: обычная доля взаимной торговли завышает большие союзы.',
    limits: ['Для ЕАЭС и СНГ с 2022 года занижен: торговля России и Беларуси друг с другом не видна.', 'Почти все союзы соседей дают высокие значения: сказывается расстояние, а не только соглашения.'],
    refs: ['iapadre2009'],
    formula: r(v('STI', 'r'), op('='), frac(r(v('HI', 'r'), minus, v('HE', 'r')), r(v('HI', 'r'), plus, v('HE', 'r')))),
    where: [['HI_r', 'доля союза в торговле его стран, делённая на его долю в торговле остального мира'], ['HE_r', 'то же для внешней торговли: доля остального мира у союза и у самого остального мира']],
    controls: [UNIONS, YEARS],
    defaults: { countries: ['u:eaeu', 'u:cis', 'u:eu', 'u:asean'], years: ALL },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Обращённость внутрь: ${who(p)}`,
    sheet: (p) => ({
      countries: p.countries,
      years: p.years,
      blocks: [
        trade('I', { flow: 'turnover', partners: ['this'] }),
        trade('T', { flow: 'turnover' }),
        trade('W', { who: 'world', flow: 'x' }),
        calc('S', 'I/T', 'доля союза в торговле его стран'),
        calc('O', '(T - I)/(2*W - T)', 'доля союза в торговле остального мира'),
        calc('H', 'S/O', 'внутренняя интенсивность HI'),
        calc('E', '(1 - S)/(1 - O)', 'внешняя интенсивность HE'),
      ],
      expr: '(H - E)/(H + E)',
      unit: { k: 'num', digits: 2 },
    }),
  },
  {
    id: 'orientation',
    group: 'similarity',
    name: 'Региональная ориентация (Йитс)',
    short: 'Какие товары занимают в экспорте в этот регион больше места, чем в экспорте в остальные страны',
    aka: ['regional orientation index', 'Yeats', 'ориентация экспорта', 'отклонение торговли', 'trade diversion'],
    what: 'Доля товара в экспорте в регион, делённая на его долю в экспорте за пределы региона. Больше единицы: в экспорте в регион товар занимает больше места, чем в экспорте в остальные страны. Это не значит, что в регион уходит большая часть товара.',
    when: 'Когда надо найти товары, которые в торговле с союзом или одним партнёром значат больше, чем в остальной. Рост у неконкурентных товаров часто считают признаком отклонения торговли.',
    limits: ['У товаров, которые продают только в регион, показатель не определён: делить не на что.', 'Высокое значение может объясняться близостью и общими стандартами, а не льготами.'],
    refs: ['yeats1998', 'mikic2007'],
    formula: r(v('RO', 'k'), op('='), frac(frac(v('X', 'rk'), v('X', 'r')), frac(v('X', 'ok'), v('X', 'o')))),
    where: [['X_rk, X_r', 'экспорт товара k и весь экспорт в регион'], ['X_ok, X_o', 'то же для остальных стран']],
    controls: [COUNTRIES('Страна', 1), { k: 'partner', step: 'data', label: 'Регион или партнёр', unions: true }, LEVEL(2, 4), YEARS, PRODUCTS],
    defaults: { countries: ['BLR'], years: [2012, 2021], partner: 'u:eaeu', level: 2 },
    bands: [{ from: 0, to: 1, label: 'доля в регион меньше' }, { from: 1, to: 1e9, label: 'доля в регион больше' }],
    chart: 'bar',
    sources: ['baci'],
    title: (p) => `Региональная ориентация: экспорт ${whose(p)} ${countryLabel(other(p), 'to')} против остальных стран${about(p)}`,
    sheet: (p) => ({
      countries: p.countries,
      years: p.years,
      blocks: [
        trade('A', { flow: 'x', by: 'product', level: p.level ?? 2, partners: [other(p)], ...goods(p) }),
        trade('T', { flow: 'x', partners: [other(p)] }),
        trade('B', { flow: 'x', by: 'product', level: p.level ?? 2, exceptPartners: [other(p)], ...goods(p) }),
        trade('V', { flow: 'x', exceptPartners: [other(p)] }),
      ],
      expr: '(A/T)/(B/V)',
      unit: { k: 'ratio' },
    }),
  },
  {
    id: 'gl',
    group: 'intra',
    name: 'Внутриотраслевая торговля (Грубель и Ллойд)',
    short: 'Продают ли страны друг другу одинаковые товары, от 0 до 1',
    aka: ['Grubel-Lloyd index', 'GL', 'intra-industry trade', 'IIT', 'индекс Грубеля-Ллойда', 'внутриотраслевой обмен', 'trade overlap', 'перекрытие торговли', 'adjusted Grubel-Lloyd'],
    what: 'Ноль: одни товары только ввозят, другие только вывозят. Единица: по каждому товару ввоз равен вывозу, как у стран с общими цепочками производства.',
    when: 'Стандартный показатель глубины промышленных связей. Часто стоит в моделях как мера интеграции.',
    limits: [LEVELS, 'Большой общий дисбаланс торговли занижает индекс.', 'Реэкспорт и возврат товаров завышают его.'],
    refs: ['grubel1975', 'greenaway1994'],
    formula: eq(id('GL'), row(num('1'), minus, frac(total('k', abs(v('X', 'k'), minus, v('M', 'k'))), total('k', paren(v('X', 'k'), plus, v('M', 'k')))))),
    where: [['X_k, M_k', 'экспорт и импорт товара k с выбранным партнёром']],
    formulaFor: (p) => {
      if (p.variant !== 'balanced' || p.by === 'product') return undefined;
      const all = total('k', paren(v('X', 'k'), plus, v('M', 'k')));
      return { formula: eq(id('GL*'), frac(row(all, minus, total('k', abs(v('X', 'k'), minus, v('M', 'k')))), row(all, minus, abs(total('k', v('X', 'k')), minus, total('k', v('M', 'k')))))) };
    },
    controls: [COUNTRIES('Страны', 12), { k: 'partner', step: 'data', label: 'С кем', world: true, unions: true }, BY('Показать', 'total', 'product'), LEVEL(4, 6, 2), YEARS, PRODUCTS, { k: 'variant', step: 'calc', label: 'Поправка на сальдо', options: [{ id: 'plain', label: 'без поправки', what: 'Обычный индекс' }, { id: 'balanced', label: 'с поправкой', what: 'Исправленный индекс Грубеля и Ллойда: общий дисбаланс торговли его не занижает. Для отдельных товаров не считается' }] }],
    defaults: { countries: ['BLR', 'KAZ', 'KGZ', 'ARM', 'UZB', 'CHN'], years: ALL, partner: 'RUS', by: 'total', level: 6, variant: 'plain' },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Внутриотраслевая торговля ${pair(p)}${p.by === 'product' ? ' по товарам' : p.variant === 'balanced' ? ' с поправкой на сальдо' : ''}${about(p)}`,
    sheet: (p) => ({
      countries: p.countries.filter((c) => c !== p.partner),
      years: p.years,
      blocks: [trade('X', { flow: 'x', by: 'product', level: p.level ?? 4, partners: withWho(p), ...goods(p) }), trade('M', { flow: 'm', by: 'product', level: p.level ?? 4, partners: withWho(p), ...goods(p) })],
      expr: p.by === 'product' ? '1 - МОДУЛЬ(X - M)/(X + M)' : p.variant === 'balanced' ? '(СУММА(X + M) - СУММА(МОДУЛЬ(X - M)))/(СУММА(X + M) - МОДУЛЬ(СУММА(X) - СУММА(M)))' : '1 - СУММА(МОДУЛЬ(X - M))/СУММА(X + M)',
      unit: { k: 'num', digits: 2 },
    }),
  },
  {
    id: 'miit',
    group: 'intra',
    name: 'Предельная внутриотраслевая торговля (Брюльхарт)',
    short: 'Меняются ли ввоз и вывоз одних товаров вместе или порознь, от 0 до 1',
    aka: ['marginal intra-industry trade', 'MIIT', 'Brülhart', 'индекс A'],
    what: 'Смотрит не на уровень, а на изменение: сдвинулись ли ввоз и вывоз одного и того же товара вместе, в одну сторону. Одновременное падение даёт такое же высокое число, как одновременный рост.',
    when: 'Когда изучают последствия открытия рынка: чем выше индекс, тем спокойнее обычно проходит перестройка отраслей.',
    limits: ['Зависит от выбранных лет и чувствителен к ценам: возьмите несколько вариантов окна.', LEVELS, 'Автор индекса пишет, что в текущих ценах он завышен: общий рост цен увеличивает и ввоз, и вывоз. Здесь как раз текущие доллары.'],
    refs: ['brulhart1994'],
    formula: eq(id('A'), row(num('1'), minus, frac(total('k', abs(op('Δ'), v('X', 'k'), minus, op('Δ'), v('M', 'k'))), total('k', paren(abs(op('Δ'), v('X', 'k')), plus, abs(op('Δ'), v('M', 'k'))))))),
    where: [['ΔX_k, ΔM_k', 'изменение экспорта и импорта товара k за выбранное число лет']],
    controls: [COUNTRIES('Страны', 12), { k: 'partner', step: 'data', label: 'С кем', world: true, unions: true }, LEVEL(4, 6, 2), YEARS, PRODUCTS, { k: 'lag', step: 'calc', label: 'За сколько лет изменение', min: 1, max: 10 }],
    defaults: { countries: ['BLR', 'KAZ', 'KGZ', 'ARM', 'UZB', 'CHN'], years: ALL, partner: 'RUS', level: 6, lag: 3 },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Предельная внутриотраслевая торговля ${pair(p)}${about(p)}`,
    sheet: (p) => {
      const n = p.lag ?? 3;
      return {
        countries: p.countries.filter((c) => c !== p.partner),
        years: p.years,
        blocks: [
          trade('X', { flow: 'x', by: 'product', level: p.level ?? 4, partners: withWho(p), ...goods(p) }),
          trade('M', { flow: 'm', by: 'product', level: p.level ?? 4, partners: withWho(p), ...goods(p) }),
          calc('P', `РАЗНОСТЬ(X; ${n})`, 'изменение экспорта'),
          calc('Q', `РАЗНОСТЬ(M; ${n})`, 'изменение импорта'),
        ],
        expr: '1 - СУММА(МОДУЛЬ(P - Q))/СУММА(МОДУЛЬ(P) + МОДУЛЬ(Q))',
        unit: { k: 'num', digits: 2 },
      };
    },
  },
];
