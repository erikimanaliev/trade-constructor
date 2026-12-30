import { kaplanMeier, spells } from '../calc/survival';
import { EDGE } from '../lang/functions';
import { width, yearAxis, type Grid } from '../data/grid';
import { NotAvailable, type Store } from '../data/store';
import { CHAPTERS, loadGrid, readMeta, readReporting, silentPair, type OneFlow } from '../data/trade';
import { loadWorldProducts } from '../data/world';
import { and, count, fmt, NBSP } from '../format';
import { frac, id, num as n0, op, paren, sup, text } from '../formula';
import { makeProductFilter, type Level } from '../products';
import type { Params } from '../recipe';
import { BY_CODE, country, countryLabel } from '../refs';
import { sameFor } from '../say';
import { blindFor, doubtFor } from '../unseen';
import { sheetCountries } from '../sheet';
import { USD } from '../unit';
import { background } from './background';
import { about, ALL, BY, FLOWS, flowOf, goods, LEVEL, mates, minus, ONE_SHEET, PARTNERS, PRODUCTS, r, span, total, v, whose, who, YEARS } from './build';
import { byGoodAndPartner, cell, columnsOf, COUNT, inFocus, itemName, labelsOf, levelOf, pct, SHARE, warn } from './complex/common';
import type { Control, Indicator } from './types';

const ONE = (label: string): Control => ({ k: 'countries', step: 'data', label, max: 1, unions: false });
const PERCENT = { k: 'percent' } as const;
const PP = { k: 'pp' } as const;
const range = ([a, b]: [number, number]) => Array.from({ length: b - a + 1 }, (_, t) => a + t);
/** Число из таблицы: чего в ней нет, то ноль, если о годе вообще что-то известно */
const reader = (g: Grid) => {
  const at = new Map(g.items.map((it, n) => [it.id, n]));
  return (key: string, t: number) => (at.has(key) ? g.y[at.get(key)! * width(g) + t] : g.rest[t]);
};
const nameOf = async (store: Store, by: Params['by'], ids: string[]) => (by === 'partner' ? (i: string) => countryLabel(i) : labelsOf(store, ids));
/** Имя внутри предложения */
const said = (by: Params['by'], i: string) => (by === 'partner' ? countryLabel(i) : itemName(i));

/** Считаем внутри отбора товаров: доли тогда не от всего экспорта */
const picked = (p: Params) => !!(p.products?.length || p.exceptProducts?.length);

const FOCUS_ONLY = 'Нужны товары из шести знаков сразу со всеми партнёрами. На сайте они есть только для стран СНГ и Китая.';

const STARS = {
  up: 'Растущие звёзды: рынок обгоняет мировую торговлю, доля страны растёт',
  miss: 'Упущенные возможности: рынок обгоняет мировую торговлю, доля страны падает',
  fall: 'Падающие звёзды: рынок отстаёт от мировой торговли, доля страны растёт',
  out: 'Отступление: рынок отстаёт от мировой торговли, доля страны падает',
  same: 'На границе: рынок растёт вровень с мировой торговлей или доля страны не изменилась',
} as const;
type Star = keyof typeof STARS;

/** Дальность, позиция на растущих рынках, новые и пропавшие товары, охват рынков и срок жизни поставок. */
export const LINK_INDICATORS: Indicator[] = [
  {
    id: 'distance',
    group: 'similarity',
    name: 'Средняя дальность торговли',
    short: 'Сколько километров в среднем проходит доллар торговли',
    aka: ['distance of trade', 'расстояние торговли', 'среднее расстояние', 'география торговли', 'разворот на восток', 'переориентация'],
    what: 'Расстояния до партнёров усреднены с весами по объёму торговли. Число растёт, когда торговля уходит к дальним рынкам, и падает, когда возвращается к соседям.',
    when: 'Когда нужно одним числом показать географический разворот торговли или проверить, стало ли расстояние менее важным.',
    limits: ['Это расстояние по прямой между крупнейшими городами двух стран, а не длина маршрута судна или поезда.', 'У больших стран оно неточно: Владивосток и Китай рядом, а от Москвы до Шанхая почти семь тысяч километров.', 'Партнёры, о торговле с которыми никто не отчитался, в среднее не входят. У России и Беларуси с 2022 года выпали друг друга. Это близкие соседи, поэтому среднее по всей торговле завышено. По отдельному товару бывает и наоборот: если остальные покупатели ещё ближе, пропуск среднее занижает.'],
    refs: ['carrere2005'],
    formula: r(v('D', 'i'), op('='), total('j', v('s', 'ij'), op('·'), v('dist', 'ij'))),
    where: [['s_ij', 'доля партнёра j в торговле страны i'], ['dist_ij', 'расстояние между крупнейшими городами, км, база CEPII Gravity']],
    controls: [ONE_SHEET('Страны', 12), FLOWS(), YEARS, PRODUCTS],
    defaults: { countries: ['RUS', 'KAZ', 'UZB', 'KGZ', 'ARM', 'CHN'], years: ALL, flow: 'x' },
    chart: 'line',
    sources: ['baci', 'gravity'],
    title: (p) => `Средняя дальность ${flowOf(p).g}: ${who(p)}${about(p)}`,
    async compute(store, p) {
      const list = sheetCountries(p.countries);
      const flow = p.flow ?? 'x';
      const [pairs, back, ...grids] = await Promise.all([
        store.parquet('gravity/pairs.parquet'),
        background(store, list, p.years, { flow, ...goods(p) }),
        ...list.map((iso) => loadGrid(store, { reporter: iso, flow, by: 'partner', years: p.years, ...goods(p) })),
      ]);
      const from = new Set(list.map((i) => country(i).c));
      const km = new Map<string, number>();
      for (let n = 0; n < pairs.i.length; n++) if (from.has(pairs.i[n])) km.set(`${pairs.i[n]}|${pairs.j[n]}`, pairs.dist[n]);
      const w = p.years[1] - p.years[0] + 1;
      const y = new Float64Array(list.length * w).fill(NaN);
      let least = 1;
      grids.forEach((g, n) => {
        const me = country(list[n]).c;
        for (let t = 0; t < w; t++) {
          let [all, near, far] = [0, 0, 0];
          g.items.forEach((it, i) => {
            const x = g.y[i * w + t];
            if (!(x > 0)) return;
            all += x;
            const d = km.get(`${me}|${country(it.id).c}`);
            if (d !== undefined) [near, far] = [near + x, far + x * d];
          });
          if (near) y[n * w + t] = far / near;
          if (all) least = Math.min(least, near / all);
        }
      });
      return {
        table: { axis: yearAxis(...p.years), dim: 'country', rows: list.map((iso) => ({ id: iso, label: countryLabel(iso), country: iso })), y, unit: { k: 'num', label: 'км', digits: 0 } },
        ...back,
        records: grids.reduce((s, g) => s + g.rows, 0),
        steps: {
          data: { text: `Торговля ${count(list.length, 'страны', 'стран', 'стран')} по партнёрам и расстояния между крупнейшими городами` },
          filter: { text: `${span(p)}${about(p)}. Расстояние известно ${least > 0.9995 ? 'для всей торговли' : `не меньше чем для ${pct(least, 1)} торговли`}` },
          calc: { text: 'Расстояния усреднены с весами по объёму торговли' },
        },
      };
    },
  },
  {
    id: 'growth-matrix',
    group: 'special',
    name: 'Матрица роста: звёзды и упущенные возможности',
    short: 'Стоит ли страна на рынках, которые растут быстрее остальных, и выигрывает ли она там',
    aka: ['матрица конкурентоспособности', 'competitiveness matrix', 'growth orientation', 'rising stars', 'missed opportunities', 'падающие звёзды', 'динамичные товары', 'TradeCAN', 'БКГ', 'динамика доли рынка'],
    what: 'Для каждого товара или рынка сравниваются два темпа. Вправо: мировой спрос на него растёт быстрее всей мировой торговли. Вверх: экспорт страны растёт быстрее этого спроса, то есть её доля увеличивается. Получаются четыре группы, от растущих звёзд до отступления.',
    when: 'Когда нужно понять, что тянет экспорт вверх и вниз: удачные товары или победы над соперниками. Хорошее начало для стратегии экспорта.',
    limits: ['Сравниваются только первый и последний год. Если один из них необычный, товар попадёт не в свою группу.', 'Рынок сравнивается со средним темпом всей мировой торговли: он может падать, но медленнее неё, и тогда окажется справа.', 'Темпы посчитаны в долларах: подорожавшее сырьё выглядит как растущий рынок.', 'Товары, которых в первом или последнем году не было в экспорте страны, на карту не попадают. Их показывает список новых и пропавших товаров.'],
    refs: ['edwards2002', 'witsoutcomes'],
    formula: r(v('g', 'k'), op('='), sup(paren(frac(v('W', 'k1'), v('W', 'k0'))), frac(n0('1'), id('T'))), minus, n0('1'), op(','), text(' '), v('h', 'k'), op('='), sup(paren(frac(v('X', 'k1'), v('X', 'k0'))), frac(n0('1'), id('T'))), minus, n0('1')),
    where: [['W_k0, W_k1', 'мировая торговля товаром k (или весь импорт рынка k) в первом и последнем году'], ['X_k0, X_k1', 'экспорт страны'], ['T', 'сколько лет между ними'], ['вправо', 'g_k минус темп всей мировой торговли'], ['вверх', 'h_k минус g_k']],
    controls: [ONE('Страна'), BY('Что на карте', 'product', 'partner'), LEVEL(4, 2, 6), { k: 'years', step: 'filter', min: 2 }, PRODUCTS, { k: 'n', step: 'calc', label: 'Сколько крупнейших показать', min: 10, max: 200, hint: 'По экспорту последнего года' }],
    defaults: { countries: ['CHN'], by: 'product', level: 4, years: [2017, 2024], n: 60 },
    chart: 'scatter',
    sources: ['baci'],
    title: (p) => `Матрица роста${p.by === 'partner' ? ' по рынкам' : ' по товарам'}: ${countryLabel(p.countries[0])}${about(p)}, ${span(p)}`,
    async compute(store, p) {
      const me = p.countries[0];
      const by = p.by === 'partner' ? 'partner' : 'product';
      const { level, notes } = by === 'partner' || p.level === 2 ? { level: 2 as Level, notes: [] } : levelOf(p.level, inFocus(me));
      const [from, to] = p.years;
      const T = to - from;
      if (T < 1) throw new NotAvailable('Для темпа роста нужны хотя бы два года.', 'Возьмите период длиннее.');
      const ends = [from, to] as const;
      const one = <A,>(f: (y: number) => Promise<A>) => Promise.all(ends.map(f));
      const [own, world, all, back] = await Promise.all([
        one((y) => loadGrid(store, { reporter: me, flow: 'x', by, level, years: [y, y], ...goods(p) })),
        one((y) => (by === 'partner' ? loadGrid(store, { reporter: 'world', flow: 'x', by, years: [y, y], ...goods(p) }) : loadWorldProducts(store, { level, years: [y, y], ...goods(p) }))),
        one((y) => loadGrid(store, { reporter: 'world', flow: 'x', by: 'total', years: [y, y] })),
        background(store, [me], p.years, { flow: 'x', ...goods(p) }),
      ]);
      const [x0, x1] = own.map(reader);
      const [w0, w1] = world.map(reader);
      const pace = (a: number, b: number) => (a > 0 && b > 0 ? ((b / a) ** (1 / T) - 1) * 100 : NaN);
      const base = pace(all[0].y[0], all[1].y[0]);
      const ids = own[1].items.map((it) => it.id).filter((i) => x1(i, 0) > 0);
      const full = ids.reduce((s, i) => s + x1(i, 0), 0);
      const known = ids.flatMap((i) => {
        const [g, h] = [pace(w0(i, 0), w1(i, 0)), pace(x0(i, 0), x1(i, 0))];
        return Number.isNaN(g) || Number.isNaN(h) ? [] : [{ id: i, x: x1(i, 0), g, h, right: g - base, up: h - g, s0: x0(i, 0) / w0(i, 0), s1: x1(i, 0) / w1(i, 0) }];
      });
      if (!known.length) throw new NotAvailable(`Нет ни одной строки, где экспорт ${countryLabel(me, 'g')} известен и за ${from}, и за ${to} год.`, 'Возьмите другие годы или товары.');
      const list = known.sort((a, b) => b.x - a.x).slice(0, p.n ?? 60);
      // Темпы это разности корней: ноль в них бывает только с точностью до округления
      const flat = (v: number) => Math.abs(v) < 1e-9;
      const star = (c: (typeof list)[number]): Star => (flat(c.right) || flat(c.up) ? 'same' : c.right >= 0 ? (c.up >= 0 ? 'up' : 'miss') : c.up >= 0 ? 'fall' : 'out');
      const name = await nameOf(store, by, list.map((c) => c.id));
      return {
        columns: columnsOf(
          list,
          (c) => ({ id: c.id, label: name(c.id), country: me, item: c.id }),
          [
            { id: 'x', label: `Экспорт, ${to}`, unit: USD, get: (c) => c.x },
            { id: 'right', label: 'Рынок против мировой торговли', unit: PP, what: 'Больше нуля: спрос на этот товар или в этой стране растёт быстрее, чем вся мировая торговля', get: (c) => c.right },
            { id: 'up', label: 'Экспорт страны против рынка', unit: PP, what: 'Больше нуля: доля страны на этом рынке растёт', get: (c) => c.up },
            { id: 'g', label: 'Рост рынка за год', unit: PERCENT, get: (c) => c.g },
            { id: 'h', label: 'Рост экспорта за год', unit: PERCENT, get: (c) => c.h },
            { id: 's0', label: `Доля на рынке, ${from}`, unit: SHARE, get: (c) => c.s0 },
            { id: 's1', label: `Доля на рынке, ${to}`, unit: SHARE, get: (c) => c.s1 },
            { id: 'part', label: picked(p) ? 'Доля в экспорте выбранных товаров' : 'Доля в экспорте страны', unit: SHARE, get: (c) => c.x / full },
          ],
          'x',
          { scatter: { x: 'right', y: 'up', size: 'x' }, texts: [{ id: 'star', label: 'Группа', get: (c) => STARS[star(c)] }] },
        ),
        broken: back.broken,
        notes: [...notes, ...back.notes],
        records: own[0].rows + own[1].rows,
        steps: {
          data: { text: `Экспорт ${countryLabel(me, 'g')} и ${by === 'partner' ? 'весь импорт каждой страны' : 'мировая торговля'} за ${from} и ${to} годы` },
          filter: { text: `Показано ${count(list.length, 'строка', 'строки', 'строк')} из ${fmt(ids.length, 0)}, это ${pct(list.reduce((s, c) => s + c.x, 0) / full, 1)} экспорта${picked(p) ? ' выбранных товаров' : ''}` },
          calc: { text: `Вся мировая торговля ${base < 0 ? 'снижалась' : 'росла'} на ${fmt(Math.abs(base), 1)}${NBSP}% в год: с этим темпом сравнивается каждый рынок` },
        },
      };
    },
    say({ columns: c, broken }, p) {
      if (!c) return [];
      const group = c.texts![0].v;
      const of = (s: Star) => c.rows.flatMap((_, i) => (group[i] === STARS[s] ? [i] : []));
      const part = (l: number[]) => pct(l.reduce((s, i) => s + cell(c, i, 'part'), 0), 1);
      const names = (l: number[]) => and(l.slice(0, 3).map((i) => said(p.by, c.rows[i].item!)));
      const tell = (s: Star, lead: string) => {
        const l = of(s);
        return l.length ? [`${lead}: ${fmt(l.length, 0)} из ${fmt(c.rows.length, 0)} в списке, ${part(l)} экспорта${picked(p) ? ' выбранных товаров' : ''}. ${l.length > 3 ? 'Крупнейшие' : 'Это'} ${names(l)}.`] : [];
      };
      const fair = sameFor(broken, '', ...p.years);
      return [
        ...tell('up', 'Растущие звёзды'),
        ...tell('miss', 'Упущенные возможности'),
        ...(fair ? [] : [`Годы ${p.years[0]} и ${p.years[1]} сравнивать нельзя: ${broken!.get('')!.what}. Группы у отдельных строк поэтому могут быть другими.`]),
      ];
    },
  },
  {
    id: 'newgoods',
    group: 'flows',
    name: 'Новые и пропавшие товары и рынки',
    short: 'Что страна начала и что перестала продавать или покупать за период',
    aka: ['новые товары', 'исчезнувшие товары', 'новые рынки', 'extensive margin', 'new products', 'диверсификация', 'born and died', 'расширение экспорта'],
    what: 'Список товаров или стран, торговля с которыми началась или прекратилась между двумя годами. Товар есть, если торговля не меньше порога, и его нет, если она меньше десятой части порога. Порог можно менять.',
    when: 'Когда спрашивают, что изменилось после санкций, соглашения или открытия завода: общий объём этого не показывает.',
    limits: ['Сравниваются два года. Разовая поставка в одном из них выглядит как новый или пропавший товар, поэтому проверьте соседние годы.', 'Если партнёр и страна перестали отчитываться, торговля неизвестна. Такие партнёры в список не попадают, это не прекращение торговли.', 'Порог сильно меняет длину списка. При низком пороге в него попадают образцы и ошибки кодов.'],
    refs: ['witsoutcomes', 'hummels2005'],
    formula: r(text('новый: '), v('X', 'k0'), op('<'), id('c'), op('/'), n0('10'), op(','), text(' '), v('X', 'k1'), op('≥'), id('c'), op(';'), text(' пропал: '), v('X', 'k0'), op('≥'), id('c'), op(','), text(' '), v('X', 'k1'), op('<'), id('c'), op('/'), n0('10')),
    where: [['X_k0, X_k1', 'торговля товаром k (или с партнёром k) в первом и последнем году'], ['c', 'порог в тысячах долларов']],
    controls: [ONE('Страна'), FLOWS('x', 'm'), BY('Что ищем', 'product', 'partner'), LEVEL(4, 6), { k: 'years', step: 'filter', min: 2 }, PARTNERS, PRODUCTS, { k: 'n', step: 'calc', label: 'Порог, тысяч долларов в год', min: 1, max: 10000, hint: 'Товар есть, если торговля не меньше порога. Нет, если меньше его десятой части' }],
    defaults: { countries: ['KAZ'], years: [2021, 2024], flow: 'x', by: 'product', level: 4, n: 1000 },
    chart: 'bar',
    sources: ['baci'],
    title: (p) => `${p.by === 'partner' ? 'Новые и пропавшие рынки' : 'Новые и пропавшие товары'}: ${flowOf(p).n} ${whose(p)}${about(p)}, ${span(p)}`,
    async compute(store, p) {
      const me = p.countries[0];
      const by = p.by === 'partner' ? 'partner' : 'product';
      const flow = (p.flow ?? 'x') as OneFlow;
      const c = p.n ?? 1000;
      const [from, to] = p.years;
      const { level, notes } = by === 'partner' ? { level: 4 as Level, notes: [] } : levelOf(p.level, inFocus(me));
      const q = { ...mates(p), ...goods(p) };
      const [g, back, { years }] = await Promise.all([loadGrid(store, { reporter: me, flow, by, level, years: p.years, ...q }), background(store, [me], p.years, { flow, ...q }), readReporting(store)]);
      const silent = [from, to].filter((y) => years[y] && !years[y].includes(country(me).c));
      const at = reader(g);
      const last = to - from;
      const all = g.items.map((it) => ({ id: it.id, a: at(it.id, 0), b: at(it.id, last) }));
      // Рост с 990 до 1010 тысяч это не новый товар: до появления должно быть меньше десятой части порога
      const born = all.filter((x) => x.a < c / 10 && x.b >= c);
      const died = all.filter((x) => x.b < c / 10 && x.a >= c);
      // Сверху самые крупные перемены, в какую бы сторону они ни шли
      const list = [...born, ...died].sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a));
      const sumOf = (k: 'a' | 'b') => all.reduce((s, x) => s + (x[k] || 0), 0);
      const [A, B] = [sumOf('a'), sumOf('b')];
      const name = await nameOf(store, by, list.toSorted((x, y) => Math.max(y.a, y.b) - Math.max(x.a, x.b)).map((x) => x.id));
      return {
        columns: columnsOf(
          list,
          (x) => ({ id: x.id, label: name(x.id), country: me, item: x.id }),
          [
            { id: 'd', label: 'Изменение', unit: USD, get: (x) => x.b - x.a },
            { id: 'a', label: String(from), unit: USD, get: (x) => x.a },
            { id: 'b', label: String(to), unit: USD, get: (x) => x.b },
            { id: 'part', label: `Доля в ${flowOf(p).p}`, unit: { k: 'share', digits: 2 }, what: `Для новых доля в ${to} году, для пропавших в ${from}`, get: (x) => (x.b >= c ? x.b / B : x.a / A) },
          ],
          'd',
          { keep: true, texts: [{ id: 'state', label: 'Что случилось', get: (x) => (x.b >= c ? 'появился' : 'пропал') }] },
        ),
        // Торговля была в оба года, просто новых и пропавших среди неё нет
        nothing: A > 0 && B > 0,
        broken: back.broken,
        blind: await doubtFor(store, [me], p.years, { flow, ...q }),
        notes: [
          ...(silent.length ? [warn('Пропажа может быть только на бумаге', `За ${and(silent.map(String))} ${silent.length > 1 ? 'годы' : 'год'} отчётов ${countryLabel(me, 'g')} в BACI нет, видно лишь то, что сообщили партнёры. Если партнёр не назвал эту торговлю, здесь она выглядит прекратившейся.`)] : []),
          ...notes,
          ...back.notes,
        ],
        records: g.rows,
        steps: {
          data: { text: `${flowOf(p).n[0].toUpperCase()}${flowOf(p).n.slice(1)} ${countryLabel(me, 'g')} ${by === 'partner' ? 'по партнёрам' : 'по товарам'}` },
          filter: { text: `${from} и ${to} годы, порог ${fmt(c, 0)}${NBSP}тыс.${NBSP}$` },
          calc: { text: `Появилось ${fmt(born.length, 0)}, пропало ${fmt(died.length, 0)}, выше порога в оба года ${fmt(all.filter((x) => x.a >= c && x.b >= c).length, 0)}` },
        },
      };
    },
    say({ columns: c }, p) {
      if (!c) return [];
      const state = c.texts![0].v;
      const word = (n: number) => (p.by === 'partner' ? count(n, 'рынок', 'рынка', 'рынков') : count(n, 'товар', 'товара', 'товаров'));
      const tell = (s: string, col: 'a' | 'b', lead: string, year: number) => {
        const l = c.rows.flatMap((_, i) => (state[i] === s ? [i] : [])).sort((x, y) => cell(c, y, col) - cell(c, x, col));
        if (!l.length) return `${lead}: ничего.`;
        const part = l.reduce((x, i) => x + cell(c, i, 'part'), 0);
        return `${lead}: ${word(l.length)}, ${pct(part, 1)} ${flowOf(p).g} ${year} года. ${l.length > 3 ? 'Крупнейшие' : 'Это'} ${and(l.slice(0, 3).map((i) => said(p.by, c.rows[i].item!)))}.`;
      };
      return [tell('появился', 'b', 'Появилось', p.years[1]), tell('пропал', 'a', 'Пропало', p.years[0])];
    },
  },
  {
    id: 'penetration',
    group: 'similarity',
    name: 'Охват мировых рынков по товарам',
    short: 'В скольких странах из всех покупателей товара уже есть поставки страны',
    aka: ['index of export market penetration', 'IEMP', 'export market penetration', 'проникновение на рынки', 'охват рынков', 'число рынков', 'географическая диверсификация'],
    what: 'По каждому товару: число стран, куда его вывозит страна, делённое на число стран, которые его вообще ввозят. Сто процентов значит, что товар продаётся всем покупателям мира.',
    when: 'Когда ищут, куда расширяться: низкий охват при большом экспорте значит, что товар продаётся немногим и новые рынки есть.',
    limits: ['Считается число рынков, а не их размер: Китай и остров Науру весят одинаково.', 'Любая поставка, даже на тысячу долларов, засчитывается. Поднимите порог, чтобы убрать случайные.', FOCUS_ONLY],
    refs: ['witsoutcomes'],
    formula: r(v('IEMP', 'ik'), op('='), frac(v('n', 'ik'), v('N', 'k'))),
    where: [['n_ik', 'сколько стран покупает товар k у страны i на сумму не меньше порога'], ['N_k', 'сколько стран ввозит товар k на ту же сумму или больше, без самой страны i. Итог считается по всем товарам, которые страна вывозит, даже если ни одна поставка до порога не дошла']],
    controls: [ONE('Страна'), { k: 'years', step: 'filter', single: true }, PRODUCTS, { k: 'n', step: 'calc', label: 'Порог, тысяч долларов в год', min: 1, max: 1000, hint: 'Меньшие поставки не считаются' }],
    defaults: { countries: ['KAZ'], years: [2023, 2023], n: 10 },
    chart: 'bar',
    sources: ['baci'],
    title: (p) => `Охват мировых рынков: экспорт ${whose(p)}${about(p)}, ${p.years[1]}`,
    async compute(store, p) {
      const me = p.countries[0];
      if (!inFocus(me)) throw new NotAvailable(`Для ${countryLabel(me, 'g')} такого расчёта на сайте нет.`, FOCUS_ONLY);
      const year = p.years[1];
      const c = p.n ?? 10;
      const filter = makeProductFilter(p.products ?? [], p.exceptProducts ?? []);
      if (filter.level > 4) throw new NotAvailable('Охват считается по четырём знакам, а товар выбран из шести.', 'Выберите позицию из четырёх знаков.');
      const [meta, files, world, back] = await Promise.all([readMeta(store), byGoodAndPartner(store, me, 'x', filter), store.parquet(`baci/w/hs4/${year}.parquet`), background(store, [me], [year, year], { flow: 'x', ...goods(p) })]);
      const mine = country(me).c;
      const sold = new Map<number, Map<number, number>>();
      let rows = 0;
      for (const f of files)
        for (let n = 0; n < f.v.length; n++) {
          if (f.t[n] !== year - meta.baseYear || !filter.test(f.k[n])) continue;
          const k = Math.floor(f.k[n] / 100);
          const m = sold.get(k) ?? new Map<number, number>();
          sold.set(k, m.set(f.p[n], (m.get(f.p[n]) ?? 0) + f.v[n]));
          rows++;
        }
      // В файлах семь верных знаков: сумма ровно на пороге могла записаться чуть меньше него
      const reaches = (x: number) => x * EDGE >= c;
      const buyers = new Map<number, number>();
      for (let n = 0; n < world.k.length; n++) if (reaches(world.m[n]) && world.c[n] !== mine) buyers.set(world.k[n], (buyers.get(world.k[n]) ?? 0) + 1);
      const list = [...sold].flatMap(([k, m]) => {
        const n = [...m.values()].filter(reaches).length;
        const N = buyers.get(k) ?? 0;
        // Товар страна вывозит, но ни на один рынок не поставила на сумму порога: охват нулевой, а рынки в мире есть
        return N ? [{ id: String(k).padStart(4, '0'), n, N, x: [...m.values()].reduce((s, x) => s + x, 0) }] : [];
      });
      if (!list.length) throw new NotAvailable(`Таких поставок у ${countryLabel(me, 'g')} за ${year} год нет.`, 'Выберите другие товары, другой год или снизьте порог.');
      const [n, N] = [list.reduce((s, x) => s + x.n, 0), list.reduce((s, x) => s + x.N, 0)];
      const name = await labelsOf(store, list.map((x) => x.id));
      return {
        columns: columnsOf(
          list,
          (x) => ({ id: x.id, label: name(x.id), country: me, item: x.id }),
          [
            { id: 'p', label: 'Охват рынков', unit: SHARE, get: (x) => x.n / x.N },
            { id: 'n', label: 'Рынков у страны', unit: COUNT, get: (x) => x.n },
            { id: 'N', label: 'Стран-покупателей в мире', unit: COUNT, get: (x) => x.N },
            { id: 'x', label: `Экспорт, ${year}`, unit: USD, get: (x) => x.x },
          ],
          'x',
          { bar: 'p' },
        ),
        blind: await blindFor(store, [me], year, goods(p)),
        ...back,
        records: rows,
        steps: {
          data: { text: `Экспорт ${countryLabel(me, 'g')} по товарам и партнёрам, импорт каждого товара всеми странами` },
          filter: { text: `${year} год, поставки от ${fmt(c, 0)}${NBSP}тыс.${NBSP}$: ${count(list.length, 'товар', 'товара', 'товаров')} из четырёх знаков` },
          calc: { text: `Всего ${fmt(n, 0)} пар «товар и рынок» из ${fmt(N, 0)} возможных, это ${pct(n / N, 1)}` },
        },
      };
    },
    say({ columns: c }, p) {
      if (!c) return [];
      const at = (i: number, k: string) => cell(c, i, k);
      const all = c.rows.map((_, i) => i);
      const add = (k: string) => all.reduce((s, i) => s + at(i, k), 0);
      const best = all.filter((i) => at(i, 'N') >= 20).sort((a, b) => at(b, 'p') - at(a, 'p'))[0];
      const big = all.slice(0, 3).map((i) => `${itemName(c.rows[i].item!)} ${fmt(at(i, 'n'), 0)} из ${fmt(at(i, 'N'), 0)}`);
      return [
        `По товарам, которые ${countryLabel(p.countries[0])} вывозит, охвачено ${pct(add('n') / add('N'), 1)} возможных рынков.`,
        `Рынков у самых крупных товаров: ${big.join(', ')}.`,
        ...(best === undefined || !at(best, 'n') ? [] : [`Среди товаров, которые покупают хотя бы 20 стран, шире всего расходится ${itemName(c.rows[best].item!)}: ${pct(at(best, 'p'))} стран-покупателей.`]),
      ];
    },
  },
  {
    id: 'survival',
    group: 'similarity',
    name: 'Выживаемость торговых связей',
    short: 'Сколько новых поставок доживает до второго, третьего, пятого года',
    aka: ['trade survival', 'duration of trade', 'Каплан', 'Мейер', 'Kaplan-Meier', 'Besedeš Prusa', 'продолжительность торговли', 'устойчивость экспорта', 'анализ выживаемости', 'survival function'],
    what: 'Связь это один товар, проданный в одну страну. Показатель следит за каждой новой связью с первого года и считает, какая часть из них живёт дольше года, двух, трёх лет. Обычно больше половины обрывается сразу.',
    when: 'Когда изучают, почему экспорт не растёт: часто дело не в малом числе новых рынков, а в том, что на них не удерживаются.',
    limits: [
      'Связи, которые уже были в первом году данных, не учитываются: неизвестно, когда они начались.',
      'Если связь ещё жива в последнем году, известно только, что она живёт не меньше. Оценка Каплана и Мейера это учитывает.',
      'Прерванная на год и возобновлённая поставка считается двумя отрезками.',
      'Поставки мельче порога считаются отсутствием торговли. От порога доля выживших зависит сильно.',
      FOCUS_ONLY,
    ],
    refs: ['besedes2006', 'kaplan1958', 'hess2012'],
    formula: r(id('S'), paren(id('n')), op('='), sup(id('e'), { t: 'sum', under: r(id('t'), op('≤'), id('n')), body: r(id('ln'), paren(n0('1'), minus, frac(v('d', 't'), v('r', 't')))) })),
    where: [['r_t', 'сколько связей дожило до года t и ещё видны'], ['d_t', 'сколько из них оборвалось после года t'], ['S(n)', 'доля связей, которые живут дольше n лет']],
    controls: [ONE('Страна'), FLOWS('x', 'm'), { k: 'years', step: 'filter', min: 3 }, PRODUCTS, { k: 'n', step: 'calc', label: 'Порог, тысяч долларов в год', min: 1, max: 1000, hint: 'Меньшие поставки считаются отсутствием торговли' }],
    defaults: { countries: ['KGZ'], years: ALL, flow: 'x', n: 10 },
    chart: 'bar',
    sources: ['baci'],
    title: (p) => `Выживаемость торговых связей: ${flowOf(p).n} ${whose(p)}${about(p)}, ${span(p)}`,
    async compute(store, p) {
      const me = p.countries[0];
      if (!inFocus(me)) throw new NotAvailable(`Для ${countryLabel(me, 'g')} такого расчёта на сайте нет.`, FOCUS_ONLY);
      const [from, to] = p.years;
      const size = to - from + 1;
      const c = p.n ?? 10;
      const flow = (p.flow ?? 'x') as OneFlow;
      const filter = makeProductFilter(p.products ?? [], p.exceptProducts ?? []);
      const [meta, reporting, back] = await Promise.all([readMeta(store), readReporting(store), background(store, [me], p.years, { flow, ...goods(p) })]);
      // Годы, за которые о торговле с партнёром не отчитался никто: там не ноль, а неизвестность
      const dark = new Map<number, boolean[]>();
      const darkOf = (code: number) => {
        let d = dark.get(code);
        const c1 = BY_CODE.get(code);
        if (!d) dark.set(code, (d = range(p.years).map((y) => !!c1 && silentPair(reporting, me, c1.i, y))));
        return d;
      };
      const found: { years: number; ended: boolean }[] = [];
      let links = 0;
      let rows = 0;
      // Группы товаров по очереди: сразу все связи большой страны в память телефона не поместятся
      for (const h of filter.chapters ?? CHAPTERS) {
        const files = await byGoodAndPartner(store, me, flow, { ...filter, chapters: [h] });
        const cells = new Map<number, Float64Array>();
        for (const f of files)
          for (let n = 0; n < f.v.length; n++) {
            const t = f.t[n] + meta.baseYear - from;
            if (t < 0 || t >= size || !filter.test(f.k[n])) continue;
            rows++;
            const key = f.k[n] * 1000 + f.p[n];
            let a = cells.get(key);
            if (!a) cells.set(key, (a = new Float64Array(size)));
            a[t] += f.v[n];
          }
        for (const [key, a] of cells) {
          const d = darkOf(key % 1000);
          for (let t = 0; t < size; t++) a[t] = d[t] ? NaN : a[t] >= c ? a[t] : 0;
          if (a.some((x) => x > 0)) links++;
          found.push(...spells(a));
        }
      }
      const life = kaplanMeier(found);
      if (found.length && !life.alive.length) throw new NotAvailable('Новые поставки начались только в последнем году: сколько они проживут, ещё не видно.', 'Возьмите больше лет или больше товаров.');
      if (!found.length) throw new NotAvailable('За эти годы не началось ни одной новой поставки, следить не за чем.', 'Возьмите больше лет, больше товаров или снизьте порог.');
      const list = Array.from(life.alive, (_, n) => n);
      return {
        columns: columnsOf(
          list,
          (n) => ({ id: String(n + 1), label: n ? `Дольше ${count(n + 1, 'года', 'лет', 'лет')}` : 'Дольше года', country: me }),
          [
            { id: 'alive', label: 'Доля живых связей', unit: SHARE, get: (n) => life.alive[n] },
            { id: 'lo', label: `Нижняя граница, 95${NBSP}%`, unit: SHARE, get: (n) => Math.max(0, life.alive[n] - 1.96 * life.se[n]) },
            { id: 'hi', label: `Верхняя граница, 95${NBSP}%`, unit: SHARE, get: (n) => Math.min(1, life.alive[n] + 1.96 * life.se[n]) },
            { id: 'risk', label: 'Связей под наблюдением', unit: COUNT, get: (n) => life.risk[n] },
            { id: 'ended', label: 'Оборвалось', unit: COUNT, get: (n) => life.ended[n] },
          ],
          'alive',
          { keep: true },
        ),
        ...back,
        records: rows,
        steps: {
          data: { text: `${flowOf(p).n[0].toUpperCase()}${flowOf(p).n.slice(1)} ${countryLabel(me, 'g')} по товарам из шести знаков и партнёрам: ${count(links, 'связь', 'связи', 'связей')}` },
          filter: { text: `${span(p)}, поставки от ${fmt(c, 0)}${NBSP}тыс.${NBSP}$. Начало видно у ${fmt(found.length, 0)} отрезков` },
          calc: { text: `Оборвалось ${fmt(found.filter((s) => s.ended).length, 0)}, остальные ещё живы или перестали быть видны` },
        },
      };
    },
    say({ columns: c }, p) {
      if (!c) return [];
      const at = (n: number) => cell(c, n - 1, 'alive');
      const half = c.rows.findIndex((_, i) => cell(c, i, 'alive') <= 0.5);
      return [
        `Из новых связей ${countryLabel(p.countries[0], 'g')} дольше года живут ${pct(at(1), 1)}${c.rows.length >= 3 ? `, дольше трёх лет ${pct(at(3), 1)}` : ''}${c.rows.length >= 5 ? `, дольше пяти ${pct(at(5), 1)}` : ''}.`,
        half < 0 ? `Больше половины связей живут дольше ${count(c.rows.length, 'года', 'лет', 'лет')}, а длиннее по этим данным не проверить.` : half ? `Половина связей или больше обрывается за ${count(half + 1, 'год', 'года', 'лет')}.` : 'Половина связей или больше обрывается в первый же год.',
      ];
    },
  },
];
