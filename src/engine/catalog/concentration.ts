import { en } from '@/i18n/t';
import { eq, frac, id, num, op, paren, row, sub, sum, sup, type F } from '../formula';
import type { Params, Sheet } from '../recipe';
import { ALL, about, BY, COUNTRIES, flowOf, FLOWS, goods, LEVEL, minus, PRODUCTS, r, times, total, trade, v, who, YEARS } from './build';
import { countLines, type Level } from '../products';
import type { Indicator } from './types';

const block = (p: Params) => trade('A', { flow: p.flow, by: p.by ?? 'partner', level: p.level ?? 4, ...goods(p) });
const sheet = (expr: (p: Params) => string, unit?: Sheet['unit']) => (p: Params): Sheet => ({ countries: p.countries, years: p.years, blocks: [block(p)], expr: expr(p), unit });
const what = (p: Params) => (p.by === 'product' ? 'по товарам' : p.flow === 'm' ? 'по поставщикам' : p.flow === 'x' ? 'по покупателям' : 'по партнёрам');
const title = (name: string) => (p: Params) => `${name} ${en() ? 'of ' : ''}${flowOf(p).g} ${what(p)}: ${who(p)}${about(p)}`;
const controls: Indicator['controls'] = [COUNTRIES('Страны', 12), FLOWS(), BY('Концентрация чего', 'partner', 'product'), LEVEL(), YEARS, PRODUCTS];
const defaults: Params = { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM'], years: ALL, flow: 'm', by: 'partner', level: 4 };
/** Для товаров n общее у всех стран: сколько позиций в справочнике. Иначе страна с коротким списком товаров выглядит разнообразнее, чем она есть. */
const lines = (p: Params) => (p.by === 'product' ? `; ${countLines((p.level ?? 4) as Level, p.products, p.exceptProducts, p.long)}` : '');
const NUMBER: [string, string] = ['n', 'для товаров: сколько позиций в справочнике, вместе с теми, которых нет в торговле; для партнёров: сколько партнёров, с которыми торговля есть'];
const S: [string, string] = ['s_k', 'доля партнёра или товара k: от 0 до 1'];
const GAP = 'Партнёры, о торговле с которыми не отчиталась ни одна сторона, в расчёт не входят. Для России и Беларуси с 2022 года это значит, что настоящая концентрация немного другая.';

/** Сосредоточенность и разнообразие: насколько торговля зависит от немногих. */
export const CONCENTRATION_INDICATORS: Indicator[] = [
  {
    id: 'hhi',
    group: 'concentration',
    name: 'Индекс концентрации (HHI)',
    short: 'Держится ли торговля на немногих партнёрах или товарах',
    aka: ['Херфиндаль', 'Хиршман', 'Герфиндаль', 'Herfindahl-Hirschman index', 'ИХХ', 'концентрация поставщиков', 'диверсификация', 'индекс концентрации ЮНКТАД', 'export concentration index', 'product concentration index'],
    what: 'Сумма квадратов долей. 10 000 значит, что партнёр один. Чем меньше число, тем равномернее распределена торговля.',
    when: 'Стандартный способ измерить зависимость от немногих поставщиков или покупателей. Обратная величина (эффективное число) показывает, скольким равным партнёрам соответствует такая концентрация.',
    limits: ['Пороги 1 000 и 1 800 придуманы для слияний компаний на рынке США. Для торговли стран это только ориентир.', 'Индекс не различает, кто именно главный партнёр: замена одного крупного на другого его не меняет.', GAP, 'Вариант «как у ЮНКТАД» повторяет формулу ЮНКТАД, но сама ЮНКТАД считает его по товарам из трёх знаков МСТК. Здесь другие коды, поэтому числа будут отличаться.'],
    refs: ['hirschman1964', 'merger2023', 'dojhhi', 'unctadconc'],
    formula: eq(id('HHI'), row(num('10 000'), times, total('k', sup(v('s', 'k'), num('2'))))),
    where: [S],
    formulaFor: (p) => {
      const h = total('k', sup(v('s', 'k'), num('2')));
      const root = (x: F) => sup(x, frac(num('1'), num('2')));
      const one = frac(num('1'), id('n'));
      if (p.variant === 'norm') return { formula: eq(id('HHI*'), row(num('10 000'), times, frac(row(h, minus, one), row(num('1'), minus, one)))), where: [S, ['n', 'сколько партнёров или товаров с ненулевой торговлей']] };
      if (p.variant === 'eff') return { formula: eq(id('N'), frac(num('1'), h)), where: [S, ['N', 'скольким равным партнёрам или товарам соответствует такая концентрация']] };
      if (p.variant === 'unctad') return { formula: eq(id('H'), frac(row(root(paren(h)), minus, root(paren(one))), row(num('1'), minus, root(paren(one))))), where: [S, NUMBER] };
      return undefined;
    },
    controls: [...controls, { k: 'variant', step: 'calc', label: 'Вид индекса', options: [{ id: 'hhi', label: 'обычный', what: 'От 0 до 10 000' }, { id: 'norm', label: 'нормированный', what: 'Без влияния числа партнёров: 0, если все равны' }, { id: 'eff', label: 'эффективное число', what: 'Скольким равным партнёрам соответствует: 10 000 / HHI' }, { id: 'unctad', label: 'как у ЮНКТАД', what: 'От 0 до 1: корень из суммы квадратов долей, нормированный на число строк' }] }],
    defaults: { ...defaults, variant: 'hhi' },
    bandsFor: (p) => (p.variant && p.variant !== 'hhi' ? undefined : [{ from: 0, to: 1000, label: 'низкая' }, { from: 1000, to: 1800, label: 'умеренная' }, { from: 1800, to: 10000, label: 'высокая' }]),
    chart: 'line',
    sources: ['baci'],
    title: (p) => title(p.variant === 'eff' ? 'Эффективное число участников' : p.variant === 'norm' ? 'Нормированный HHI' : p.variant === 'unctad' ? 'Индекс концентрации ЮНКТАД' : 'Концентрация (HHI)')(p),
    sheet: (p) => {
      if (p.variant !== 'unctad') return sheet(() => (p.variant === 'norm' ? 'HHIН(A)' : p.variant === 'eff' ? '10000/HHI(A)' : 'HHI(A)'), p.variant === 'eff' ? { k: 'num', digits: 1 } : { k: 'hhi' })(p);
      const n = p.by === 'product' ? countLines((p.level ?? 4) as Level, p.products, p.exceptProducts, p.long) : 'СЧЁТ(A)';
      // Партнёр или товар один: сосредоточенность полная, а формула делила бы ноль на ноль
      return sheet(() => `ЕСЛИ(СЧЁТ(A) = 1; 1; (КОРЕНЬ(HHI(A)/10000) - КОРЕНЬ(1/${n}))/(1 - КОРЕНЬ(1/${n})))`, { k: 'num', digits: 3 })(p);
    },
  },
  {
    id: 'cr',
    group: 'concentration',
    name: 'Доля крупнейших (CR)',
    short: 'Сколько приходится на одного, трёх или пять главных партнёров',
    aka: ['concentration ratio', 'CR1', 'CR3', 'CR5', 'коэффициент концентрации'],
    what: 'Сумма долей нескольких самых крупных партнёров или товаров, в процентах.',
    when: 'Когда концентрацию нужно объяснить человеку без формул: «на три страны приходится 70 % импорта».',
    limits: ['Не видит, что внутри этой группы и за её пределами.', GAP],
    refs: [],
    formula: eq(sub(id('CR'), id('n')), row(num('100'), times, sum(row(id('k'), op('≤'), id('n')), v('s', 'k')))),
    where: [S, ['n', 'сколько крупнейших взяли. Порядок по убыванию доли']],
    controls: [...controls, { k: 'n', step: 'calc', label: 'Сколько крупнейших', min: 1, max: 20 }],
    defaults: { ...defaults, n: 3 },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Доля ${p.n === 1 ? 'крупнейшего' : `${p.n ?? 3} крупнейших`} в ${flowOf(p).p} ${what(p)}: ${who(p)}${about(p)}`,
    sheet: (p) => sheet(() => `CR(A; ${p.n ?? 3})`)(p),
  },
  {
    id: 'theil',
    group: 'concentration',
    name: 'Индекс Тейла',
    short: 'Неравномерность долей, которую можно разложить на части',
    aka: ['Theil index', 'неравенство', 'диверсификация экспорта', 'export diversification'],
    what: 'Ноль, если все партнёры или товары равны. Чем больше, тем сильнее торговля сосредоточена.',
    when: 'Когда важна раскладка на «новые товары» и «перевес старых»: Тейл, в отличие от HHI, делится на части точно. Разложение есть отдельным показателем.',
    limits: ['Величина зависит от числа строк, поэтому сравнивайте расчёты на одном уровне подробности.', GAP],
    refs: ['theil1967', 'cadot2011'],
    formula: eq(id('T'), row(frac(num('1'), id('n')), total('k', frac(v('x', 'k'), id('μ')), op('·'), op('ln'), frac(v('x', 'k'), id('μ'))))),
    where: [['x_k', 'торговля с партнёром или товаром k'], ['μ', 'среднее по всем строкам'], NUMBER],
    controls,
    defaults: { ...defaults, flow: 'x', by: 'product' },
    chart: 'line',
    sources: ['baci'],
    title: title('Индекс Тейла'),
    sheet: sheet((p) => `ТЕЙЛ(A${lines(p)})`, { k: 'num', digits: 2 }),
  },
  {
    id: 'gini',
    group: 'concentration',
    name: 'Коэффициент Джини',
    short: 'Неравенство партнёров или товаров по размеру, от 0 до 1',
    aka: ['Gini coefficient', 'Gini-Hirschman', 'неравномерность'],
    what: 'Ноль, если все одинаковые. Ближе к единице, если почти всё приходится на немногих.',
    when: 'Когда нужен показатель, знакомый по неравенству доходов, или сравнение с работами, где использован Джини.',
    limits: ['Для экспорта по подробным товарам почти всегда выше 0,9, поэтому различия стран видны плохо.', GAP],
    refs: ['cadot2011'],
    formula: eq(id('G'), row(frac(row(num('2'), total('k', row(id('k'), op('·'), v('s', 'k')))), id('n')), minus, frac(row(id('n'), op('+'), num('1')), id('n')))),
    where: [['s_k', 'доли по возрастанию'], NUMBER],
    controls,
    defaults: { ...defaults, flow: 'x', by: 'product' },
    chart: 'line',
    sources: ['baci'],
    title: title('Коэффициент Джини'),
    sheet: sheet((p) => `ДЖИНИ(A${lines(p)})`, { k: 'num', digits: 3 }),
  },
  {
    id: 'entropy',
    group: 'concentration',
    name: 'Разнообразие по Шеннону',
    short: 'Энтропия долей и «эффективное» число партнёров',
    aka: ['entropy', 'энтропия', 'Shannon', 'разнообразие', 'effective number'],
    what: 'Чем больше партнёров и чем они равнее, тем выше энтропия. Экспонента от неё показывает, скольким равным партнёрам соответствует такое разнообразие.',
    when: 'Когда важно учесть и мелких партнёров: HHI почти целиком определяется крупными, а энтропия замечает хвост.',
    limits: ['Без перевода в эффективное число значение трудно прочитать.', GAP],
    refs: ['shannon1948'],
    formula: r(id('H'), op('='), minus, total('k', v('s', 'k'), op('·'), op('ln'), v('s', 'k')), op(','), { t: 'text', v: '  ' }, id('N'), op('='), sup(id('e'), id('H'))),
    where: [S, ['N', 'эффективное число партнёров или товаров']],
    controls: [...controls, { k: 'variant', step: 'calc', label: 'Что показать', options: [{ id: 'eff', label: 'эффективное число', what: 'Экспонента от энтропии' }, { id: 'h', label: 'энтропию', what: 'Сама сумма с логарифмами' }] }],
    defaults: { ...defaults, variant: 'eff' },
    chart: 'line',
    sources: ['baci'],
    title: (p) => title(p.variant === 'h' ? 'Энтропия' : 'Эффективное разнообразие')(p),
    sheet: (p) => sheet(() => (p.variant === 'h' ? 'ЭНТРОПИЯ(A)' : 'EXP(ЭНТРОПИЯ(A))'), { k: 'num', digits: p.variant === 'h' ? 2 : 1 })(p),
  },
  {
    id: 'count',
    group: 'concentration',
    name: 'Число партнёров или товаров',
    short: 'Со сколькими странами торгуют и сколько разных товаров вывозят',
    aka: ['extensive margin', 'количество товаров', 'ассортимент экспорта', 'число стран'],
    what: 'Сколько строк с ненулевой торговлей. Простейшая мера ширины торговли.',
    when: 'Когда нужно понять, растёт торговля за счёт новых товаров и рынков или за счёт старых.',
    limits: ['Поставка на тысячу долларов считается так же, как на миллиард. Потоки меньше тысячи долларов в BACI тоже есть, но записаны не все: такие поставки страны часто не публикуют.', GAP],
    refs: ['cadot2011', 'hummels2005'],
    formula: eq(id('N'), row(total('k', op('['), v('x', 'k'), op('>'), num('0'), op(']')))),
    where: [['x_k', 'торговля с партнёром или товаром k'], ['[…]', 'единица, если торговля есть']],
    controls,
    defaults: { ...defaults, flow: 'x', by: 'product', level: 6 },
    chart: 'line',
    sources: ['baci'],
    title: (p) => `Сколько ${p.by === 'product' ? 'товаров' : 'партнёров'} в ${flowOf(p).p}: ${who(p)}${about(p)}`,
    sheet: sheet(() => 'СЧЁТ(A)'),
  },
];
