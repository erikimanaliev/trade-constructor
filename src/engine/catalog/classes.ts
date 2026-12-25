import { loadByClass, type ByClass, type Scheme } from '../data/classes';
import { yearAxis } from '../data/grid';
import type { Store } from '../data/store';
import { count } from '../format';
import type { Row } from '../outcome';
import type { Params } from '../recipe';
import { countryLabel } from '../refs';
import { sheetCountries } from '../sheet';
import { USD, type Unit } from '../unit';
import { background } from './background';
import { ALL, COUNTRIES, flowOf, FLOWS, mates, PARTNERS, r, span, times, total, v, who, whose, YEARS } from './build';
import { info } from './complex/common';
import { frac, num, op, sum } from '../formula';
import type { Control, Indicator, Special } from './types';

/** Строка ответа: из каких классов она сложена */
interface Part {
  id: string;
  label: string;
  of: string[];
}

const LEVELS: Part[] = [
  { id: 'ht', label: 'Высокие технологии', of: ['ht1', 'ht2'] },
  { id: 'mt', label: 'Средние технологии', of: ['mt1', 'mt2', 'mt3'] },
  { id: 'lt', label: 'Низкие технологии', of: ['lt1', 'lt2'] },
  { id: 'rb', label: 'На основе природных ресурсов', of: ['rb1', 'rb2'] },
  { id: 'pp', label: 'Сырьё', of: ['pp'] },
  { id: 'un', label: 'Вне классификации', of: ['un'] },
];
const DETAILS: Part[] = [
  { id: 'ht1', label: 'Высокие: электроника и электротехника', of: ['ht1'] },
  { id: 'ht2', label: 'Высокие: лекарства, самолёты, приборы', of: ['ht2'] },
  { id: 'mt1', label: 'Средние: автомобили', of: ['mt1'] },
  { id: 'mt2', label: 'Средние: химия, сталь, волокна', of: ['mt2'] },
  { id: 'mt3', label: 'Средние: машины и двигатели', of: ['mt3'] },
  { id: 'lt1', label: 'Низкие: ткани, одежда, обувь', of: ['lt1'] },
  { id: 'lt2', label: 'Низкие: мебель, металлоизделия, пластик', of: ['lt2'] },
  { id: 'rb1', label: 'На основе ресурсов: еда и древесина', of: ['rb1'] },
  { id: 'rb2', label: 'На основе ресурсов: нефтепродукты, руды, стекло', of: ['rb2'] },
  ...LEVELS.slice(4),
];
const USES: Part[] = [
  { id: 'int', label: 'Промежуточные товары', of: ['int'] },
  { id: 'cap', label: 'Инвестиционные товары', of: ['cap'] },
  { id: 'con', label: 'Потребительские товары', of: ['con'] },
  { id: 'fuel', label: 'Нефтепродукты', of: ['fuel'] },
  { id: 'cars', label: 'Легковые автомобили', of: ['cars'] },
  { id: 'un', label: 'Прочее', of: ['un'] },
];

const HIGH = [
  { id: 'ht', label: 'высокие технологии', what: 'Электроника, лекарства, самолёты, приборы', of: ['ht1', 'ht2'], in: 'высокотехнологичных товаров' },
  { id: 'mht', label: 'средние и высокие', what: 'К высоким добавлены автомобили, станки, химия и сталь', of: ['ht1', 'ht2', 'mt1', 'mt2', 'mt3'], in: 'средне- и высокотехнологичных товаров' },
  { id: 'lt', label: 'низкие технологии', what: 'Одежда, обувь, мебель, простые изделия', of: ['lt1', 'lt2'], in: 'низкотехнологичных товаров' },
  { id: 'rb', label: 'на основе природных ресурсов', what: 'Переработанные продукты, нефтепродукты, древесина', of: ['rb1', 'rb2'], in: 'товаров на основе ресурсов' },
  { id: 'pp', label: 'сырьё', what: 'Зерно, нефть, газ, необработанные металлы', of: ['pp'], in: 'сырья' },
];
const RAW = [
  { id: 'all', label: 'всё сырьё', what: 'Топливо, руды и металлы, продовольствие, сельскохозяйственное сырьё, золото и камни', of: ['fuels', 'ores', 'food', 'agri', 'gold'], in: 'сырья' },
  { id: 'fuels', label: 'топливо', what: 'Нефть, газ, уголь, нефтепродукты, электричество', of: ['fuels'], in: 'топлива' },
  { id: 'ores', label: 'руды и металлы', what: 'Руды и цветные металлы. Чёрная металлургия по ЮНКТАД это уже обработка', of: ['ores'], in: 'руд и металлов' },
  { id: 'gold', label: 'золото и драгоценные камни', what: 'Немонетарное золото, алмазы, жемчуг', of: ['gold'], in: 'золота и камней' },
  { id: 'food', label: 'продовольствие', what: 'Еда, напитки, табак, масла', of: ['food'], in: 'продовольствия' },
  { id: 'agri', label: 'сельскохозяйственное сырьё', what: 'Древесина, хлопок, каучук, кожи', of: ['agri'], in: 'сельскохозяйственного сырья' },
  { id: 'manuf', label: 'обработанные товары', what: 'Всё, что прошло переработку на заводе, вместе с чёрной металлургией', of: ['manuf'], in: 'обработанных товаров' },
];
const pick = <T extends { id: string }>(list: T[], p: Params) => list.find((x) => x.id === p.variant) ?? list[0];

const ROUGH = 'Для стран вне СНГ и Китая на сайте есть только четыре знака. Если внутри позиции лежат товары разных классов, она делится так же, как в мировой торговле. На странах СНГ и Китае такая замена меняла доли обычно меньше чем на 1 п. п., самое большее на 3,4 п. п.';
const roughNote = (list: string[]) => (list.length ? [info('Часть стран посчитана приблизительно', `${list.length > 4 ? count(list.length, 'страна', 'страны', 'стран') : list.map((i) => countryLabel(i)).join(', ')}: есть только четыре знака, поэтому позиции, где смешаны разные классы, разделены по составу мировой торговли.`)] : []);

const partOf = (c: ByClass, ids: string[]) => Float64Array.from(c.total, (_, t) => ids.reduce((s, id) => s + (c.of.get(id)?.[t] ?? 0), 0));
const put = (rows: Row[], lines: Float64Array[], p: Params, dim: 'country' | 'part', unit: Unit) => {
  const w = p.years[1] - p.years[0] + 1;
  const y = new Float64Array(rows.length * w);
  lines.forEach((l, i) => y.set(l, i * w));
  return { axis: yearAxis(...p.years), dim, rows, y, unit };
};
const divide = (a: Float64Array, b: Float64Array) => a.map((x, t) => (b[t] > 0 ? x / b[t] : NaN));

/** Из чего состоит торговля одной страны. */
async function composition(store: Store, p: Params, scheme: Scheme, parts: Part[], money: boolean): Promise<Special> {
  const me = p.countries[0];
  const flow = p.flow ?? 'x';
  const [c, back] = await Promise.all([loadByClass(store, { scheme, reporter: me, flow, years: p.years, ...mates(p) }), background(store, [me], p.years, { flow, ...mates(p) })]);
  const sums = parts.map((x) => partOf(c, x.of));
  return {
    table: put(parts.map((x) => ({ id: x.id, label: x.label, item: x.id })), money ? sums : sums.map((s) => divide(s, c.total)), p, 'part', money ? USD : { k: 'share' }),
    ...back,
    notes: [...back.notes, ...roughNote(c.rough ? [me] : [])],
    records: c.rows,
    steps: {
      data: { text: `${flowOf(p).n[0].toUpperCase()}${flowOf(p).n.slice(1)} ${countryLabel(me, 'g')} по товарам из ${c.rough ? 'четырёх' : 'шести'} знаков` },
      filter: { text: `${span(p)}, все товары` },
      calc: { text: `Каждый товар отнесён к одному из классов, классов ${parts.length}` },
    },
  };
}

/** Доля нескольких классов у многих стран. */
async function shares(store: Store, p: Params, scheme: Scheme, of: string[]): Promise<Special> {
  const list = sheetCountries(p.countries);
  const flow = p.flow ?? 'x';
  const [all, back] = await Promise.all([Promise.all(list.map((iso) => loadByClass(store, { scheme, reporter: iso, flow, years: p.years, ...mates(p) }))), background(store, p.countries, p.years, { flow, ...mates(p) })]);
  return {
    table: put(list.map((iso) => ({ id: iso, label: countryLabel(iso), country: iso })), all.map((c) => divide(partOf(c, of), c.total)), p, 'country', { k: 'share' }),
    ...back,
    notes: [...back.notes, ...roughNote(list.filter((_, i) => all[i].rough))],
    records: all.reduce((s, c) => s + c.rows, 0),
    steps: {
      data: { text: `${flowOf(p).n[0].toUpperCase()}${flowOf(p).n.slice(1)} ${count(list.length, 'страны', 'стран', 'стран')} по товарам` },
      filter: { text: `${span(p)}, все товары` },
      calc: { text: 'Каждый товар отнесён к классу, стоимость нужных классов поделена на всю торговлю' },
    },
  };
}

const SHARE_FORMULA = r(v('s', 'c'), op('='), frac(total('k∈c', v('X', 'k')), sum({ t: 'id', v: 'k' }, v('X', 'k'))), times, num('100'));
const WHERE: [string, string][] = [['X_k', 'торговля товаром k'], ['c', 'класс товаров, в сумме берутся только товары этого класса'], ['s_c', 'доля класса во всей торговле']];
const ONE: Control = { k: 'countries', step: 'data', label: 'Страна', max: 1, unions: true };
const MANY = COUNTRIES('Страны', 12);
const LALL_LIMIT = 'Класс присвоен товару, а не заводу. Сборка телефонов из ввезённых деталей тоже считается высокими технологиями.';

/** Группировки товаров по смыслу: технологии, сырьё, назначение. */
export const CLASS_INDICATORS: Indicator[] = [
  {
    id: 'tech',
    group: 'structure',
    name: 'Состав торговли по уровню технологий (Лалл)',
    short: 'Сколько в экспорте сырья, простых изделий и сложной техники',
    aka: ['классификация Лалла', 'Lall', 'технологическая структура', 'technological structure', 'высокотехнологичный экспорт', 'high-tech', 'обработанные товары', 'несырьевой экспорт'],
    what: 'Каждый товар относится к одному из пяти уровней: сырьё, изделия на основе природных ресурсов, низкие, средние и высокие технологии. Видно, что страна продаёт миру и как это меняется.',
    when: 'Когда обсуждают качество экспорта, индустриализацию и уход от сырья. Классификация Лалла принята в работах ЮНКТАД.',
    limits: [LALL_LIMIT, 'Классы составлены в 2000 году. Некоторые товары с тех пор стали проще, но остались на прежнем уровне.', 'Золото, монеты, произведения искусства и электричество Лалл не классифицирует. У Кыргызстана и Узбекистана из-за золота эта часть большая.', ROUGH],
    refs: ['lall2000', 'unctadlall'],
    formula: SHARE_FORMULA,
    where: WHERE,
    controls: [ONE, FLOWS('x', 'm'), YEARS, PARTNERS, { k: 'variant', step: 'calc', label: 'Что показать', options: [{ id: 'five', label: 'доли пяти уровней', what: 'Коротко' }, { id: 'ten', label: 'доли подробных групп', what: 'Отдельно автомобили, химия, электроника, одежда' }, { id: 'usd', label: 'пять уровней в долларах', what: 'Стоимость' }] }],
    defaults: { countries: ['RUS'], years: ALL, flow: 'x', variant: 'five' },
    chart: 'share',
    sources: ['baci'],
    title: (p) => `${flowOf(p).n[0].toUpperCase()}${flowOf(p).n.slice(1)} ${whose(p)} по уровню технологий`,
    compute: (store, p) => composition(store, p, 'lall', p.variant === 'ten' ? DETAILS : LEVELS, p.variant === 'usd'),
  },
  {
    id: 'hightech',
    group: 'structure',
    name: 'Доля высокотехнологичного экспорта',
    short: 'Сравнение стран: какая часть торговли приходится на сложные товары',
    aka: ['высокие технологии', 'high-tech exports', 'high technology share', 'технологичность экспорта', 'доля машин и электроники', 'Лалл'],
    what: 'Доля товаров выбранного уровня технологий во всём экспорте или импорте страны. По умолчанию высокие технологии: электроника, лекарства, самолёты, приборы.',
    when: 'Когда страны нужно сравнить одним числом. Весь состав одной страны показывает соседний показатель по Лаллу.',
    limits: [LALL_LIMIT, 'У Всемирного банка доля считается от экспорта обработанных товаров и по списку ОЭСР. Списки и знаменатели разные, поэтому его числа могут быть и выше, и ниже.', ROUGH],
    refs: ['lall2000', 'unctadlall'],
    formula: SHARE_FORMULA,
    where: WHERE,
    controls: [MANY, FLOWS('x', 'm'), YEARS, PARTNERS, { k: 'variant', step: 'calc', label: 'Уровень технологий', options: HIGH.map(({ id, label, what }) => ({ id, label, what })) }],
    defaults: { countries: ['CHN', 'RUS', 'BLR', 'KAZ', 'UZB', 'ARM'], years: ALL, flow: 'x', variant: 'ht' },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Доля ${pick(HIGH, p).in} в ${flowOf(p).p}: ${who(p)}`,
    compute: (store, p) => shares(store, p, 'lall', pick(HIGH, p).of),
  },
  {
    id: 'commodity',
    group: 'structure',
    name: 'Сырьевая зависимость экспорта',
    short: 'Какую часть экспорта даёт сырьё, порог ЮНКТАД 60 %',
    aka: ['commodity dependence', 'доля сырья', 'сырьевой экспорт', 'топливо', 'руды и металлы', 'продовольствие', 'голландская болезнь', 'несырьевой экспорт', 'сырьевая экономика'],
    what: 'Сырьё это топливо, руды и цветные металлы, продовольствие, сельскохозяйственное сырьё, золото и камни. ЮНКТАД называет страну зависимой от сырья, если на него приходится больше 60 % экспорта товаров.',
    when: 'Когда говорят о голландской болезни, ценовых шоках и диверсификации.',
    limits: ['Порог в 60 % относится ко всему экспорту страны. Если выбраны отдельные партнёры, это доля сырья в торговле с ними, а не зависимость страны.', 'ЮНКТАД усредняет долю за три года, здесь она показана за каждый год. Перед выводом посмотрите три последних.', 'Доля растёт вместе с ценами на сырьё, даже если его вывозят столько же.', 'Группы заданы кодами МСТК: алюминий и медь это сырьё, а сталь уже обработанный товар.', ROUGH],
    refs: ['commodity2025'],
    formula: SHARE_FORMULA,
    where: WHERE,
    controls: [MANY, FLOWS('x', 'm'), YEARS, PARTNERS, { k: 'variant', step: 'calc', label: 'Какое сырьё', options: RAW.map(({ id, label, what }) => ({ id, label, what })) }],
    defaults: { countries: ['RUS', 'KAZ', 'AZE', 'UZB', 'KGZ', 'ARM', 'BLR', 'CHN'], years: ALL, flow: 'x', variant: 'all' },
    bandsFor: (p) => ((p.variant ?? 'all') === 'all' && p.flow !== 'm' && !p.partners?.length && !p.exceptPartners?.length ? [{ from: 0, to: 0.6, label: 'зависимости нет' }, { from: 0.6, to: 1, label: 'зависима от сырья' }] : undefined),
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Доля ${pick(RAW, p).in} в ${flowOf(p).p}: ${who(p)}`,
    compute: (store, p) => shares(store, p, 'unctad', pick(RAW, p).of),
  },
  {
    id: 'bec',
    group: 'structure',
    name: 'Потребительские, промежуточные и инвестиционные товары (BEC)',
    short: 'Для чего ввозят товар: съесть, переработать или поставить в цех',
    aka: ['BEC', 'broad economic categories', 'назначение товаров', 'капитальные товары', 'capital goods', 'intermediate goods', 'consumer goods', 'промежуточный импорт', 'инвестиционный импорт', 'детали и компоненты'],
    what: 'Делит торговлю по назначению. Промежуточные товары идут в производство, инвестиционные это машины и оборудование, потребительские покупают семьи.',
    when: 'Когда спрашивают, работает ли импорт на производство или на потребление, и насколько страна встроена в цепочки поставок.',
    limits: [
      'Легковые автомобили и бензин покупают и семьи, и предприятия. ООН не относит их ни к одному классу, поэтому они показаны отдельно. В BACI все нефтепродукты это один код, бензин из них не выделить.',
      'Один товар может идти на разное: мука из магазина и мука для пекарни лежат в одном коде.',
      ROUGH,
    ],
    refs: ['bec2002'],
    formula: SHARE_FORMULA,
    where: WHERE,
    controls: [ONE, FLOWS('m', 'x'), YEARS, PARTNERS, { k: 'variant', step: 'calc', label: 'Что показать', options: [{ id: 'share', label: 'доли', what: 'Состав, все части дают 100 %' }, { id: 'usd', label: 'доллары', what: 'Стоимость' }] }],
    defaults: { countries: ['RUS'], years: ALL, flow: 'm', variant: 'share' },
    chart: 'share',
    sources: ['baci'],
    title: (p) => `${flowOf(p).n[0].toUpperCase()}${flowOf(p).n.slice(1)} ${whose(p)} по назначению товаров`,
    compute: (store, p) => composition(store, p, 'bec', USES, p.variant === 'usd'),
  },
];
