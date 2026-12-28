import { mapping, type Mapped } from '../../calc/mapping';
import { width, type Grid } from '../../data/grid';
import { NotAvailable, type Store } from '../../data/store';
import { loadGrid, readMeta, readReporting } from '../../data/trade';
import { loadWorldProducts } from '../../data/world';
import { and, count, fmt, NBSP } from '../../format';
import { eq, frac, id, num as n0, op, row, sub, text } from '../../formula';
import type { Note } from '../../outcome';
import { makeProductFilter, type Level } from '../../products';
import { country, countryLabel } from '../../refs';
import { USD } from '../../unit';
import type { Indicator } from '../types';
import { cell, columnsOf, inFocus, itemName, labelsOf, levelOf, LOST, lostPart, num, pct, preliminary, SHARE, unseen, unseenNames, warn } from './common';

const GROUPS = {
  A: 'A: есть преимущество, продаёт больше, чем покупает',
  B: 'B: есть преимущество, но покупает больше, чем продаёт',
  C: 'C: преимущества нет, но продаёт больше, чем покупает',
  D: 'D: преимущества нет, покупает больше, чем продаёт',
} as const;
type Group = keyof typeof GROUPS;
const groupName = (g?: Mapped['group']) => (g ? GROUPS[g] : 'нет группы');

const DIGITS = { 2: 'двух', 4: 'четырёх', 6: 'шести' };
/** На двух знаках это уже группы товаров */
const goods = (n: number, code: string) => (code.length === 2 ? count(n, 'группа', 'группы', 'групп') : count(n, 'товар', 'товара', 'товаров'));

/** Торговля страны с партнёрами, которая за год не видна: сколько экспорта и импорта на неё приходилось раньше. */
async function hiddenIn(store: Store, iso: string, year: number) {
  const { years } = await readReporting(store);
  if (!years[year] || years[year].includes(country(iso).c)) return null;
  const meta = await readMeta(store);
  const [x, m] = await Promise.all((['x', 'm'] as const).map(async (flow) => unseen(await loadGrid(store, { reporter: iso, flow, by: 'partner', years: meta.years }), year)));
  return { x, m, most: Math.max(lostPart(x), lostPart(m)), said: `${pct(lostPart(x), 1)} экспорта и ${pct(lostPart(m), 1)} импорта`, who: unseenNames(lostPart(x) > lostPart(m) ? x : m, 3) };
}

export const productMap: Indicator = {
  id: 'mapping',
  group: 'special',
  name: 'Карта товаров: преимущество и сальдо',
  short: 'На каких товарах страна специализируется и продаёт ли их больше, чем покупает',
  aka: ['product mapping', 'продуктовая карта', 'Widodo', 'Видодо', 'RSCA', 'TBI', 'trade balance index', 'индекс Лафая', 'сравнительное преимущество и торговый баланс', 'четыре квадранта', 'специализация'],
  what: 'Каждый товар получает место на карте с двумя осями. Вверх: есть ли у страны преимущество, то есть занимает ли товар в её экспорте больше места, чем в мировом. Вправо: продаёт ли она этого товара больше, чем покупает. Получаются четыре группы. A: преимущество есть, вывоз больше ввоза. B: преимущество есть, но ввоз больше. C: преимущества нет, но вывоз больше. D: нет ни того, ни другого.',
  when: 'Когда нужно одним взглядом увидеть, на чём держится экспорт страны и какие товары появились в нём за последние годы.',
  limits: [
    'Группа B часто значит сборку или перепродажу: страна много вывозит товара, но ещё больше ввозит. Торговая статистика не показывает, сколько стоимости создано внутри страны.',
    'Преимущество здесь это итог торговли, а не её причина. На него влияют пошлины, субсидии, санкции и транспорт, а не только издержки.',
    'Чем крупнее код, тем больше разных товаров внутри, и ввоз с вывозом складываются в одну точку. Сравните с шестью знаками.',
    'У Видодо из мирового экспорта вычтены сама страна и сам товар. Здесь обычный индекс Баласса, как в остальных расчётах сайта. Группы от этого не меняются: знак преимущества в обоих случаях один и тот же.',
    'В первом и последнем году может быть случайная крупная поставка. Перед выводом посмотрите соседние годы.',
  ],
  refs: ['widodo2009', 'dalum1998', 'laursen2015', 'balassa1965', 'lafay1992'],
  formula: row(
    eq(sub(id('RSCA'), id('k')), frac(row(sub(id('RCA'), id('k')), op('−'), n0('1')), row(sub(id('RCA'), id('k')), op('+'), n0('1')))),
    op(','),
    text(' '),
    eq(sub(id('TBI'), id('k')), frac(row(sub(id('X'), id('k')), op('−'), sub(id('M'), id('k'))), row(sub(id('X'), id('k')), op('+'), sub(id('M'), id('k'))))),
  ),
  where: [
    ['RSCA_k', 'преимущество в товаре k по шкале от −1 до 1, ноль значит «как в среднем в мире»'],
    ['RCA_k', 'доля товара k в экспорте страны, делённая на его долю в мировом экспорте'],
    ['TBI_k', 'сальдо товара k к обороту: −1, если его только ввозят, 1, если только вывозят'],
    ['X_k, M_k', 'экспорт и импорт товара k'],
  ],
  controls: [
    { k: 'countries', step: 'data', label: 'Страна', max: 1, unions: false },
    { k: 'level', step: 'data', options: [2, 4, 6] },
    { k: 'years', step: 'filter' },
    { k: 'products', step: 'filter' },
  ],
  defaults: { countries: ['CHN'], years: [2012, 2024], level: 4, products: [] },
  chart: 'scatter',
  sources: ['baci'],
  title: (p) => `Карта товаров: ${countryLabel(p.countries[0])}, ${p.years[1]} год`,
  async compute(store, p) {
    const iso = p.countries[0];
    const [from, to] = p.years;
    const { level, notes }: { level: Level; notes: Note[] } = p.level === 2 ? { level: 2, notes: [] } : levelOf(p.level, inFocus(iso));
    const filter = makeProductFilter(p.products ?? [], p.exceptProducts ?? []);
    if (filter.level > level) throw new NotAvailable(`Товары выбраны подробнее, чем показаны: на карте коды из ${DIGITS[level]} знаков.`, 'Включите шесть знаков или выберите товары крупнее.');
    const [gone, before] = await Promise.all([hiddenIn(store, iso, to), from < to ? hiddenIn(store, iso, from) : null]);
    if (gone && gone.most > LOST)
      throw new NotAvailable(`За ${to} год не видна большая часть торговли ${countryLabel(iso, 'g')}: не отчитались ни она сама, ни партнёры (${gone.who}). Раньше на них приходилось ${gone.said}.`, 'Возьмите год, за который страна отчиталась.');
    const q = { reporter: iso, by: 'product' as const, level, years: p.years };
    const [x, m, world] = await Promise.all([loadGrid(store, { ...q, flow: 'x' }), loadGrid(store, { ...q, flow: 'm' }), loadWorldProducts(store, { level, years: p.years })]);
    const at = (g: Grid) => {
      const place = new Map(g.items.map((it, n) => [it.id, n]));
      return (code: string, y: number) => (place.has(code) ? g.y[place.get(code)! * width(g) + y - from] : 0);
    };
    const [X, M, W] = [at(x), at(m), at(world)];
    // Мировой экспорт в знаменателе RCA считается по всем товарам, а не только по тем, которыми торгует страна
    const codes = [...new Set([...x.items, ...m.items, ...world.items].map((it) => it.id))];
    const mapOf = (y: number) => mapping(codes.map((code) => ({ id: code, x: X(code, y), m: M(code, y), w: W(code, y) })));
    const shown = (code: string) => filter.test(Number(code) * 10 ** (6 - level) + (level < 6 ? 1 : 0));
    const now = mapOf(to);
    const all = now.reduce((s, g) => s + g.x, 0);
    const traded = now.filter((g) => g.x + g.m > 0 && shown(g.id));
    if (!traded.length) throw new NotAvailable(`Таких товаров в торговле ${countryLabel(iso, 'g')} за ${to} год нет.`, 'Выберите другие товары или другой год.');
    const was = from < to && !(before && before.most > LOST) ? new Map(mapOf(from).map((g) => [g.id, g.group])) : null;
    // Товар был в группе A, а торговля им прекратилась: в подсчёте вышедших он тоже нужен
    const list = [...traded, ...now.filter((g) => g.x + g.m === 0 && was?.get(g.id) === 'A' && shown(g.id))];
    const name = await labelsOf(store, list.toSorted((a, b) => b.x - a.x).map((g) => g.id));
    return {
      columns: columnsOf(
        list,
        (g) => ({ id: g.id, label: name(g.id), country: iso, item: g.id }),
        [
          { id: 'x', label: `Экспорт, ${to}`, unit: USD, get: (g) => g.x },
          { id: 'm', label: `Импорт, ${to}`, unit: USD, get: (g) => g.m },
          { id: 'rsca', label: 'Преимущество (RSCA)', unit: num(2), what: 'Больше нуля: в экспорте страны товар занимает больше места, чем в мировом', get: (g) => g.rsca },
          { id: 'tbi', label: 'Сальдо к обороту (TBI)', unit: num(2), what: 'Больше нуля: вывоз больше ввоза', get: (g) => g.tbi },
          { id: 'rca', label: 'Индекс Баласса (RCA)', unit: num(2), get: (g) => g.rca },
          { id: 'part', label: 'Доля в экспорте страны', unit: SHARE, get: (g) => g.x / all },
        ],
        'x',
        {
          scatter: { x: 'tbi', y: 'rsca', size: 'x' },
          texts: [
            { id: 'group', label: 'Группа', get: (g) => groupName(g.group) },
            ...(was ? [{ id: 'was', label: `Группа в ${from}${NBSP}году`, get: (g: Mapped) => groupName(was.get(g.id)) }] : []),
          ],
        },
      ),
      notes: [
        ...(gone && gone.most >= 0.01 ? [warn('Видна не вся торговля', `За ${to} год ${countryLabel(iso)} не передаёт данные в ООН, цифры собраны по отчётам партнёров. Не видна торговля с теми, кто тоже не отчитался: ${gone.who}. Раньше на них приходилось ${gone.said}.`)] : []),
        ...(before && before.most > LOST ? [warn(`${from} год не показан`, `За него не видна большая часть торговли ${countryLabel(iso, 'g')}: раньше на молчащих партнёров приходилось ${before.said}.`)] : []),
        ...(await preliminary(store, to)),
        ...notes,
      ],
      records: x.rows + m.rows,
      steps: {
        data: { text: `Экспорт и импорт ${countryLabel(iso, 'g')} и мировой экспорт по товарам из ${DIGITS[level]} знаков` },
        filter: { text: `${to} год${was ? `, для сравнения ${from}` : ''}. ${goods(traded.length, list[0].id)}${traded.length < now.filter((g) => g.x + g.m > 0).length ? ' после отбора, преимущество считается по всему экспорту' : ''}` },
        calc: { text: `С преимуществом страна вывозит ${goods(list.filter((g) => g.rsca > 0).length, list[0].id)}, больше продаёт, чем покупает: ${fmt(list.filter((g) => g.tbi > 0).length, 0)}` },
      },
    };
  },
  say({ columns: c }, p) {
    if (!c) return [];
    const texts = (id: string) => c.texts!.find((t) => t.id === id)?.v.map((v) => (v[1] === ':' ? v[0] : ''));
    const now = texts('group')!;
    const code = c.rows[0].item!;
    const was = texts('was');
    const of = (test: (i: number) => boolean) => c.rows.flatMap((_, i) => (test(i) ? [i] : []));
    const told = (g: Group) => {
      const list = of((i) => now[i] === g);
      const part = pct(list.reduce((s, i) => s + cell(c, i, 'part'), 0), 1);
      return p.products?.length ? `${goods(list.length, code)}, ${part} всего экспорта` : `${goods(list.length, code)}, ${part} экспорта`;
    };
    // Строки уже стоят по убыванию экспорта
    const top = (list: number[]) => {
      const names = and(list.slice(0, 3).map((i) => itemName(c.rows[i].item!)));
      return list.length > 3 ? `${goods(list.length, code)}, крупнейшие ${names}` : names;
    };
    const came = was ? of((i) => now[i] === 'A' && was[i] !== 'A') : [];
    const left = was ? of((i) => now[i] !== 'A' && was[i] === 'A') : [];
    return [
      `${countryLabel(p.countries[0])}, ${p.years[1]}${NBSP}год. Преимущество и вывоз больше ввоза (группа A): ${told('A')}.`,
      `Преимущество, но ввоз больше вывоза (B): ${told('B')}. Без преимущества, но вывоз больше ввоза (C): ${told('C')}. Ни того, ни другого (D): ${told('D')}.`,
      ...(came.length ? [`Вошли в группу A с ${p.years[0]}${NBSP}года: ${top(came)}.`] : []),
      ...(left.length ? [`Вышли из группы A: ${top(left)}.`] : []),
    ];
  },
};
