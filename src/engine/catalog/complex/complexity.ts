import { densityOf, gainOf, outlookOf, proximity, standardize } from '../../calc/complexity';
import { loadWorldYear, RULE, type ComplexYear } from '../../calc/worldyear';
import { row as gridRow, yearAxis } from '../../data/grid';
import { NotAvailable } from '../../data/store';
import { readMeta } from '../../data/trade';
import { loadWorldProducts } from '../../data/world';
import { and, count, fmt, NBSP } from '../../format';
import { frac, id, num, op, paren, row, sub, sum, text } from '../../formula';
import type { Note } from '../../outcome';
import { BY_CODE, countryLabel, expandCountries, productLabel } from '../../refs';
import { notSameFor, sameFor } from '../../say';
import { USD } from '../../unit';
import { blindFor, unevenYears } from '../../unseen';
import type { Indicator } from '../types';
import { cell, columnsOf, COUNT, during, fourDigits, info, listed, mirrored, num as digits, pct, preliminary, SHARE, span, warn } from './common';

const RULES = `Берём страны, где живёт не меньше ${fmt(RULE.people / 1e6, 0)}${NBSP}млн человек, а экспорт не меньше ${fmt(RULE.exports / 1e6, 0)}${NBSP}млрд долларов, и товары с мировым экспортом от ${fmt(RULE.world / 1e3, 0)}${NBSP}млн долларов. У остальных индекс скачет от случайных поставок.`;
const isoOf = (code: number) => BY_CODE.get(code)?.i ?? String(code);
const heading = (k: number) => String(k).padStart(4, '0');
const phiOf = new WeakMap<ComplexYear, Float64Array>();

/** Близость товаров считаем один раз на год. */
function near(w: ComplexYear): Float64Array {
  let phi = phiOf.get(w);
  if (!phi) phiOf.set(w, (phi = proximity(w.m, w.rows.length, w.cols.length)));
  return phi;
}

const steps = (w: ComplexYear) => ({
  data: { text: `BACI, ${w.year} год: ${count(w.all.countries.length, 'страна', 'страны', 'стран')}, ${count(w.all.products.length, 'товар', 'товара', 'товаров')} из четырёх знаков, ${count(w.records, 'запись', 'записи', 'записей')}` },
  filter: { text: `Осталось ${count(w.rows.length, 'страна', 'страны', 'стран')} и ${count(w.cols.length, 'товар', 'товара', 'товаров')}: остальные слишком малы` },
});

/** Кого из выбранных в расчёте нет. */
function missing(w: ComplexYear, chosen: string[]): Note[] {
  const have = new Set(w.rows.map((i) => isoOf(w.all.countries[i])));
  const out = chosen.filter((i) => !have.has(i));
  if (!out.length) return [];
  return [info('Не все страны попали в расчёт', `${RULES} Поэтому здесь нет: ${listed(out.map((i) => countryLabel(i)), 8)}.`)];
}

const unsure = (w: ComplexYear): Note[] =>
  w.lambda[1] > 0.95 * w.lambda[0]
    ? [warn('Порядок стран неустойчив', 'Два главных направления различий между странами почти одинаково сильны, поэтому небольшая правка данных может заметно поменять места.')]
    : [];

const M = sub(id('M'), row(id('c'), id('p')));
const RCA_RULE: [string, string] = ['M_cp', '1, если страна c вывозит товар p с преимуществом (RCA не меньше 1), иначе 0'];

export const eci: Indicator = {
  id: 'eci',
  group: 'complexity',
  name: 'Сложность экономики (ECI)',
  short: 'Место страны в мире по тому, насколько разнообразен и редок её экспорт',
  aka: ['economic complexity index', 'индекс экономической сложности', 'Идальго', 'Хаусманн', 'рейтинг стран', 'диверсификация экспорта', 'COI', 'complexity outlook'],
  what: 'Индекс высокий у стран, которые вывозят с преимуществом много разных товаров, причём таких, что мало кто ещё умеет делать. Низкий у тех, кто вывозит немного товаров и таких, которые вывозят многие. Ноль означает среднюю страну этого года.',
  when: 'Когда нужно сравнить страны по тому, что они умеют производить на экспорт, а не по объёму торговли. В статьях индекс берут, чтобы объяснить различия в доходе и темпах роста стран.',
  limits: [
    'Число показывает отклонение от средней страны в том же году. Индекс может вырасти и потому, что другие упали.',
    'Виден только вывоз товаров. Услуги и производство для внутреннего рынка сюда не попадают.',
    'Реэкспорт поднимает индекс: чужие товары попадают в список того, что страна «умеет».',
    'В статье 2009 года сложность считали повторным усреднением, это метод отражений. Здесь взят собственный вектор, как в пакете ecomplexity Лаборатории роста Гарварда.',
    'Места могут отличаться от Атласа Гарварда и OEC: там другие коды товаров и другой отбор стран, а в Атласе с 2026 года вместо порога RCA плавная шкала. За 2023 год, до этой перемены, места 145 общих стран различались обычно на 5, корреляция 0,94. Россия среди них 80-я, а в Атласе 100-я.',
  ],
  refs: ['hidalgo2009', 'hausmann2014', 'hidalgo2007'],
  formula: row(
    sub(id('ECI'), id('c')),
    op('='),
    frac(row(sub(id('K'), id('c')), op('−'), text('среднее '), id('K')), row(text('станд. отклонение '), id('K'))),
    op(','),
    text(' K это второй собственный вектор матрицы '),
    sub(id('S'), row(id('c'), id('d'))),
    op('='),
    sum(id('p'), frac(row(M, op('·'), sub(id('M'), row(id('d'), id('p')))), row(sub(id('k'), id('c')), op('·'), sub(id('k'), id('p'))))),
  ),
  where: [
    RCA_RULE,
    ['k_c', 'разнообразие: сколько товаров страна вывозит с преимуществом'],
    ['k_p', 'распространённость: сколько стран вывозит этот товар с преимуществом'],
    ['S_cd', 'насколько похожи наборы товаров стран c и d'],
    ['K', 'собственный вектор для второго по величине собственного числа. Знак выбран так, чтобы индекс рос вместе с разнообразием'],
  ],
  controls: [
    { k: 'countries', step: 'data', label: 'Какие страны показать', max: 230, unions: false, all: true },
    { k: 'years', step: 'filter', single: true },
  ],
  defaults: { countries: ['g:exussr', 'CHN', 'TUR', 'IND', 'IRN', 'VNM', 'POL', 'DEU', 'JPN', 'USA'], years: [2024, 2024] },
  bands: [{ from: -5, to: 0, label: 'ниже средней страны' }, { from: 0, to: 5, label: 'выше средней страны' }],
  chart: 'bar',
  sources: ['baci', 'wb'],
  title: (p) => `Сложность экономики стран ${during([p.years[1], p.years[1]])}`,
  async compute(store, p) {
    const year = p.years[1];
    const w = await loadWorldYear(store, year);
    const [nc, np] = [w.rows.length, w.cols.length];
    const phi = near(w);
    const coi = standardize(
      Float64Array.from(w.rows, (_, c) => {
        const has = w.m.subarray(c * np, (c + 1) * np);
        return outlookOf(has, densityOf(has, phi, np), w.raw);
      }),
    );
    const place = [...w.eci.keys()].sort((a, b) => w.eci[b] - w.eci[a]);
    const rank = new Map(place.map((c, n) => [c, n + 1]));
    const all = Array.from({ length: nc }, (_, c) => ({ c, iso: isoOf(w.all.countries[w.rows[c]]) }));
    const chosen = expandCountries(p.countries);
    const want = p.countries.includes('all') ? null : new Set(chosen);
    const list = want ? all.filter((r) => want.has(r.iso)) : all;
    if (!list.length) throw new NotAvailable('Ни одна из выбранных стран не попала в расчёт сложности.', RULES);
    return {
      columns: columnsOf(
        list,
        (r) => ({ id: r.iso, label: countryLabel(r.iso), country: r.iso }),
        [
          { id: 'eci', label: 'ECI', unit: digits(2), what: 'На сколько стандартных отклонений страна выше или ниже средней', get: (r) => w.eci[r.c] },
          { id: 'rank', label: `Место из ${nc}`, unit: COUNT, get: (r) => rank.get(r.c)! },
          { id: 'div', label: 'Товаров с преимуществом', unit: COUNT, what: 'Разнообразие: у скольких товаров RCA не меньше 1', get: (r) => w.diversity[r.c] },
          { id: 'ubi', label: 'Сколько стран их вывозит в среднем', unit: digits(1), what: 'Средняя распространённость: чем меньше, тем более редкие товары у страны', get: (r) => w.spread[r.c] },
          { id: 'coi', label: 'Простор для роста (COI)', unit: digits(2), what: 'Много ли рядом сложных товаров, которых у страны ещё нет. Ноль это средняя страна', get: (r) => coi[r.c] },
          { id: 'x', label: 'Экспорт', unit: USD, get: (r) => w.total[w.rows[r.c]] },
        ],
        'eci',
        { scatter: { x: 'div', y: 'eci', size: 'x' } },
      ),
      blind: await blindFor(store, list.map((r) => r.iso), year),
      notes: [...(await preliminary(store, year)), ...(await mirrored(store, list.map((r) => r.iso), [year, year])), ...unsure(w), ...(want ? missing(w, chosen) : [])],
      records: w.records,
      steps: { ...steps(w), calc: { text: `Сравнили наборы товаров ${count(nc, 'страны', 'стран', 'стран')} и расставили их по сложности` } },
    };
  },
  say({ columns: c }, p) {
    if (!c) return [];
    const place = (i: number) => `${c.rows[i].label} на ${fmt(cell(c, i, 'rank'), 0)}-м месте (ECI ${fmt(cell(c, i, 'eci'), 2)})`;
    const n = c.rows.length;
    const out = [n > 1 ? `Выше всех из выбранных ${place(0)}, ниже всех ${place(n - 1)}.` : `${place(0)}.`];
    const ru = c.rows.findIndex((r) => r.id === 'RUS');
    if (ru > 0 && ru < n - 1) out.push(`${place(ru)}: с преимуществом страна вывозит ${count(cell(c, ru, 'div'), 'товар', 'товара', 'товаров')} из четырёх знаков.`);
    if (p.countries.includes('all')) out.push(`Всего в расчёте ${count(n, 'страна', 'страны', 'стран')}.`);
    return out;
  },
};

export const eciYears: Indicator = {
  ...eci,
  id: 'eci-years',
  name: 'Сложность экономики по годам',
  short: 'Как менялся индекс сложности ECI у выбранных стран',
  what: 'Тот же индекс сложности, посчитанный отдельно за каждый год. Показывает, приближается ли страна по набору экспорта к самым сложным экономикам или отстаёт от них.',
  when: 'Когда важна динамика: изменилась ли структура экспорта страны после кризиса, санкций, запуска новых производств. Этот же ряд можно взять переменной в панельную модель.',
  controls: [
    { k: 'countries', step: 'data', label: 'Страны', max: 12, unions: false },
    { k: 'years', step: 'filter', min: 2 },
  ],
  defaults: { countries: ['RUS', 'KAZ', 'BLR', 'UZB', 'KGZ', 'ARM', 'CHN'], years: [2012, 2024] },
  chart: 'line',
  title: (p) => `Сложность экономики, ${span(p.years)}`,
  async compute(store, p) {
    const chosen = expandCountries(p.countries);
    const c = await store.parquet('baci/w/panel.parquet');
    const { baseYear } = await readMeta(store);
    const [from, to] = p.years;
    const size = to - from + 1;
    const y = new Float64Array(chosen.length * size).fill(NaN);
    const at = new Map(chosen.map((iso, n) => [iso, n]));
    const world = new Set<number>();
    let records = 0;
    for (let r = 0; r < c.c.length; r++) {
      const v = c.eci[r];
      // Пустая клетка таблицы приходит как null, NaN или ноль: ровно нулевым индекс не бывает
      if (!v || !Number.isFinite(v)) continue;
      const t = c.t[r] + baseYear - from;
      if (t < 0 || t >= size) continue;
      world.add(c.c[r]);
      const n = at.get(isoOf(c.c[r]));
      if (n === undefined) continue;
      y[n * size + t] = v;
      records++;
    }
    const empty = chosen.filter((_, n) => y.subarray(n * size, (n + 1) * size).every(Number.isNaN));
    return {
      table: { axis: yearAxis(from, to), dim: 'country', rows: chosen.map((iso) => ({ id: iso, label: countryLabel(iso), country: iso })), y, unit: digits(2) },
      broken: await unevenYears(store, chosen, p.years, {}),
      notes: [
        ...(await preliminary(store, to)),
        ...(await mirrored(store, chosen, p.years)),
        ...(empty.length ? [info('Не для всех стран есть индекс', `${RULES} Не попали: ${and(empty.map((i) => countryLabel(i)))}.`)] : []),
      ],
      records,
      steps: {
        data: { text: `Готовый индекс из таблицы стран: ${count(world.size, 'страна', 'страны', 'стран')}, по одному числу на год` },
        filter: { text: `${count(chosen.length, 'страна', 'страны', 'стран')}, ${span(p.years)}` },
        calc: { text: 'Индекс каждого года посчитан отдельно, по всем странам сразу' },
      },
    };
  },
  say({ table: t, broken }) {
    if (!t) return [];
    const w = t.axis.labels.length;
    const all = t.rows.flatMap((r, n) => {
      const line = t.y.subarray(n * w, (n + 1) * w);
      const a = line.findIndex((v) => !Number.isNaN(v));
      let b = w - 1;
      while (b > a && Number.isNaN(line[b])) b--;
      return a < 0 || a === b ? [] : [{ r, a, b, d: line[b] - line[a], end: line[b], start: line[a] }];
    });
    // Страны сравниваем за один и тот же отрезок: у кого-то индекс есть не за все годы
    const [lo, hi] = [Math.max(...all.map((x) => x.a)), Math.min(...all.map((x) => x.b))];
    const even = all.every((x) => x.a === lo && x.b === hi);
    const common = all.flatMap((x) => {
      const line = t.y.subarray(t.rows.indexOf(x.r) * w, (t.rows.indexOf(x.r) + 1) * w);
      return lo < hi && !Number.isNaN(line[lo] + line[hi]) ? [{ ...x, a: lo, b: hi, d: line[hi] - line[lo], end: line[hi], start: line[lo] }] : [];
    });
    const alike = even || common.length === all.length;
    const change = (even ? all : alike ? common : all).filter((x) => sameFor(broken, x.r.id, t.axis.labels[x.a], t.axis.labels[x.b]));
    const lone = all.length === 1 && !change.length ? [`Индекс ${countryLabel(all[0].r.id, 'g')} в ${t.axis.labels[all[0].b]} году ${fmt(all[0].end, 2)}.`] : [];
    if (!change.length) return [...lone, ...notSameFor(broken)];
    const told = notSameFor(broken, change.map((x) => x.r.id));
    change.sort((x, z) => z.d - x.d);
    if (!alike && change.length > 1) return [`Индекс известен у стран за разные годы, поэтому рост между странами не сравниваем. ${change.slice(0, 3).map((x) => `У ${countryLabel(x.r.id, 'g')} с ${fmt(x.start, 2)} в ${t.axis.labels[x.a]} до ${fmt(x.end, 2)} в ${t.axis.labels[x.b]}`).join('; ')}.`, ...told];
    const tell = (c: (typeof change)[0]) => `${countryLabel(c.r.id, 'g')}: с ${fmt(c.start, 2)} в ${t.axis.labels[c.a]} до ${fmt(c.end, 2)} в ${t.axis.labels[c.b]}`;
    const [best, worst] = [change[0], change[change.length - 1]];
    // Сравниваем то, что видно: разница в третьем знаке это не рост и не снижение
    const way = (c: (typeof change)[0]) => (fmt(c.start, 2) === fmt(c.end, 2) ? 0 : Math.sign(c.d));
    if (change.length > 1 && !way(best) && !way(worst)) return ['Индекс у всех выбранных стран почти не изменился.', ...told];
    return [...(change.length === 1 ? [`Индекс ${tell(best)}.`] : [`${way(best) > 0 ? 'Сильнее всех индекс вырос' : way(best) < 0 ? 'Меньше всех индекс снизился' : 'Индекс почти не изменился'} у ${tell(best)}.`, `${way(worst) < 0 ? 'Сильнее всех снизился' : way(worst) > 0 ? 'Меньше всех вырос' : 'Почти не изменился'} у ${tell(worst)}.`]), ...told];
  },
};

export const pci: Indicator = {
  id: 'pci',
  group: 'complexity',
  name: 'Сложность товаров (PCI)',
  short: 'Какие товары вывозят только страны с разнообразным экспортом, а какие почти все',
  aka: ['product complexity index', 'индекс сложности продукции', 'сложность продукта', 'технологичность товара'],
  what: 'Товар сложный, если с преимуществом его вывозит мало стран и сами эти страны сложные. Обычно наверху станки, химия и приборы, внизу сырьё и продукты тропиков. Шкала общая с ECI: сложность страны равна средней сложности товаров, которые она вывозит с преимуществом.',
  when: 'Когда нужно оценить не объём, а качество товарного набора: чем торгуют страны, куда сдвигается экспорт, какие отрасли считать сложными без ручной классификации.',
  limits: [
    'Индекс ничего не знает о самом производстве. Он выводит сложность из того, кто товар вывозит.',
    'Внутри одной позиции из четырёх знаков лежат разные вещи: дешёвые и дорогие, детали и готовые изделия.',
    'Редкий, но простой товар (руда, которая есть у двух стран) может получить завышенное место, если эти страны сложные.',
  ],
  refs: ['hidalgo2009', 'hausmann2014'],
  formula: row(
    sub(id('PCI'), id('p')),
    op('='),
    frac(row(frac(sub(id('Q'), id('p')), sub(id('λ'), num('2'))), op('−'), text('среднее '), id('K')), row(text('станд. отклонение '), id('K'))),
    op(','),
    text(' '),
    sub(id('Q'), id('p')),
    op('='),
    frac(num('1'), sub(id('k'), id('p'))),
    sum(id('c'), row(M, op('·'), sub(id('K'), id('c')))),
  ),
  where: [
    RCA_RULE,
    ['k_p', 'сколько стран вывозит товар с преимуществом'],
    ['K_c', 'сложность страны до нормировки: то же K, что в формуле ECI'],
    ['λ_2', 'второе по величине собственное число матрицы S из формулы ECI'],
    ['среднее, станд. отклонение', 'берутся по странам, поэтому ECI и PCI лежат на одной шкале'],
  ],
  controls: [
    { k: 'years', step: 'filter', single: true },
    { k: 'products', step: 'filter' },
  ],
  defaults: { countries: [], years: [2024, 2024], products: [] },
  chart: 'bar',
  sources: ['baci', 'wb'],
  title: (p) => `Сложность товаров ${during([p.years[1], p.years[1]])}${p.products?.length ? `: ${p.products.slice(0, 3).map(productLabel).join(', ')}` : ''}`,
  async compute(store, p) {
    const year = p.years[1];
    const w = await loadWorldYear(store, year);
    const f = fourDigits(p);
    const place = [...w.pci.keys()].sort((a, b) => w.pci[b] - w.pci[a]);
    const rank = new Map(place.map((k, n) => [k, n + 1]));
    const list = [...w.cols.keys()].filter((k) => f.test(w.all.products[w.cols[k]] * 100 + 1));
    if (!list.length) throw new NotAvailable('Среди выбранных товаров нет ни одного, который прошёл отбор.', RULES);
    return {
      columns: columnsOf(
        list,
        (k) => ({ id: heading(w.all.products[w.cols[k]]), label: productLabel(heading(w.all.products[w.cols[k]])), item: heading(w.all.products[w.cols[k]]) }),
        [
          { id: 'pci', label: 'PCI', unit: digits(2), what: 'Ноль это сложность средней страны', get: (k) => w.pci[k] },
          { id: 'rank', label: `Место из ${w.cols.length}`, unit: COUNT, get: (k) => rank.get(k)! },
          { id: 'ubi', label: 'Стран с преимуществом', unit: COUNT, what: 'Распространённость: сколько стран вывозит товар с RCA не меньше 1', get: (k) => w.ubiquity[k] },
          { id: 'w', label: 'Мировой экспорт', unit: USD, get: (k) => w.world[w.cols[k]] },
        ],
        'pci',
        { scatter: { x: 'ubi', y: 'pci', size: 'w' } },
      ),
      notes: [...(await preliminary(store, year)), ...unsure(w)],
      records: w.records,
      steps: { ...steps(w), calc: { text: `Сложность ${count(w.cols.length, 'товара', 'товаров', 'товаров')} посчитана по всем странам, показано ${fmt(list.length, 0)}` } },
    };
  },
  say({ columns: c }) {
    if (!c) return [];
    const n = c.rows.length;
    const name = (i: number) => `«${c.rows[i].label}» (PCI ${fmt(cell(c, i, 'pci'), 2)})`;
    return n < 2 ? [`Сложность товара ${name(0)}.`] : [`Самый сложный товар в списке ${name(0)}, самый простой ${name(n - 1)}.`];
  },
};

const SPACE_SORT: Record<string, string> = { near: 'density', complex: 'pci', gain: 'gain' };

export const space: Indicator = {
  id: 'space',
  group: 'complexity',
  name: 'Что страна могла бы вывозить',
  short: 'Товары, в которых у страны ещё нет преимущества, но которые близки к её экспорту',
  aka: ['product space', 'пространство товаров', 'density', 'плотность', 'близость товаров', 'proximity', 'диверсификация', 'opportunity gain', 'COG', 'opportunity outlook gain', 'relatedness'],
  what: 'Если два товара часто вывозят одни и те же страны, для них, видимо, нужны похожие знания, сырьё и поставщики. Плотность показывает, какая часть таких близких товаров у страны уже есть. Рядом стоят сложность товара, размер мирового рынка и его рост.',
  when: 'Когда ищут направления диверсификации экспорта или проверяют, вырос ли экспорт рядом с тем, что страна уже умела.',
  limits: [
    'В списке все товары, где RCA меньше единицы. Часть из них страна уже вывозит, иногда на большие суммы: смотрите столбец с экспортом.', 'Плотность это статистическая связь, а не совет. Спрос, издержки, логистика, пошлины и санкции в неё не входят.',
    'Близость выведена из торговли всех стран. Почему товары встречаются вместе, метод не объясняет.',
    'Товар может делаться внутри страны и не вывозиться: метод этого не видит.',
    'Реэкспорт добавляет стране товары, которых она не производит, и завышает плотность вокруг них.',
    'Близость товара к самому себе равна единице, как в пакете ecomplexity для Python. В пакете для Stata она равна нулю, поэтому плотность там немного другая.',
  ],
  refs: ['hidalgo2007', 'hausmann2014', 'hidalgo2009'],
  formula: row(
    sub(id('d'), row(id('c'), id('p'))),
    op('='),
    frac(sum(id('q'), row(sub(id('M'), row(id('c'), id('q'))), op('·'), sub(id('φ'), row(id('p'), id('q'))))), sum(id('q'), sub(id('φ'), row(id('p'), id('q'))))),
    op(','),
    text(' '),
    sub(id('φ'), row(id('p'), id('q'))),
    op('='),
    id('min'),
    paren(row(id('P'), paren(row(id('p'), op('|'), id('q'))), op(','), text(' '), id('P'), paren(row(id('q'), op('|'), id('p'))))),
  ),
  where: [
    ['d_cp', 'плотность: доля близких к товару p позиций, которые страна c уже вывозит с преимуществом. Расстояние равно 1 − d'],
    ['φ_pq', 'близость товаров p и q: меньшая из двух вероятностей вывозить один, если вывозится другой'],
    ['M_cq', '1, если страна c вывозит товар q с преимуществом (RCA не меньше 1), иначе 0'],
    ['Прибавка к простору', 'насколько новый товар приблизит страну к другим сложным товарам, которых у неё нет (COG, complexity outlook gain). Как в пакете ecomplexity Лаборатории роста Гарварда, сложность здесь берётся до вычитания среднего, а сложность самого товара не вычитается'],
  ],
  controls: [
    { k: 'countries', step: 'data', label: 'Страна', max: 1, unions: false },
    { k: 'years', step: 'filter' },
    { k: 'products', step: 'filter' },
    {
      k: 'variant',
      step: 'calc',
      label: 'Что поставить первым',
      options: [
        { id: 'near', label: 'Ближайшие', what: 'Товары, рядом с которыми страна уже многое вывозит' },
        { id: 'complex', label: 'Самые сложные', what: 'Товары, которые вывозят только сложные экономики' },
        { id: 'gain', label: 'Дающие простор', what: 'Товары, которые откроют путь к другим сложным' },
      ],
    },
  ],
  defaults: { countries: ['KAZ'], years: [2019, 2024], products: [], variant: 'near' },
  chart: 'scatter',
  sources: ['baci', 'wb'],
  title: (p) => `Товары без преимущества, близкие к экспорту ${countryLabel(p.countries[0], 'g')}, ${p.years[1]} год`,
  async compute(store, p) {
    const [from, year] = p.years;
    const iso = expandCountries(p.countries)[0];
    const w = await loadWorldYear(store, year);
    const c = w.rows.findIndex((i) => isoOf(w.all.countries[i]) === iso);
    if (c < 0) throw new NotAvailable(`Для ${countryLabel(iso, 'g')} такой расчёт за ${year} год не получится: страна не прошла отбор.`, RULES);
    const np = w.cols.length;
    const phi = near(w);
    const has = w.m.subarray(c * np, (c + 1) * np);
    const density = densityOf(has, phi, np);
    const gain = gainOf(has, phi, w.raw);
    const world = await loadWorldProducts(store, { years: [from, year], level: 4 });
    const f = fourDigits(p);
    const list = [...w.cols.keys()].filter((k) => !has[k] && f.test(w.all.products[w.cols[k]] * 100 + 1));
    if (!list.length) {
      const asked = w.all.products.flatMap((k, i) => (f.test(k * 100 + 1) ? [i] : []));
      const strong = asked.some((i) => w.rca[w.rows[c] * w.all.products.length + i] >= 1);
      throw new NotAvailable(
        strong
          ? `Выбранные товары ${countryLabel(iso)} уже вывозит с преимуществом (RCA не меньше 1), а здесь только те, где преимущества ещё нет.`
          : 'Выбранные товары не прошли отбор: их мировой экспорт слишком мал или торговли ими не было.',
        'Возьмите другие товары или уберите отбор.',
      );
    }
    const line = w.rows[c] * w.all.products.length;
    const own = has.reduce((s, v) => s + v, 0);
    const growth = (k: number) => {
      const r = gridRow(world, heading(w.all.products[w.cols[k]]));
      return r && r[0] > 0 && year > from ? (r[year - from] / r[0]) ** (1 / (year - from)) - 1 : NaN;
    };
    const code = (k: number) => heading(w.all.products[w.cols[k]]);
    return {
      columns: columnsOf(
        list,
        (k) => ({ id: code(k), label: productLabel(code(k)), country: iso, item: code(k) }),
        [
          { id: 'density', label: 'Плотность', unit: SHARE, what: 'Какая часть близких товаров у страны уже есть', get: (k) => density[k] },
          { id: 'pci', label: 'Сложность товара (PCI)', unit: digits(2), get: (k) => w.pci[k] },
          { id: 'gain', label: 'Прибавка к простору', unit: digits(2), what: 'Насколько товар приблизит страну к другим сложным товарам (COG)', get: (k) => gain[k] },
          { id: 'rca', label: 'RCA сейчас', unit: digits(2), what: 'Меньше 1: преимущества пока нет', get: (k) => w.rca[line + w.cols[k]] },
          { id: 'x', label: 'Экспорт страны', unit: USD, get: (k) => w.all.x[line + w.cols[k]] },
          { id: 'w', label: 'Мировой рынок', unit: USD, get: (k) => w.world[w.cols[k]] },
          ...(year > from ? [{ id: 'growth', label: `Рост рынка в год, ${from}–${year}`, unit: SHARE, what: 'Среднегодовой темп мирового экспорта в долларах', get: growth }] : []),
          { id: 'distance', label: 'Расстояние', unit: digits(2), what: '1 минус плотность', get: (k) => 1 - density[k] },
        ],
        SPACE_SORT[p.variant ?? 'near'] ?? 'density',
        { scatter: { x: 'density', y: 'pci', size: 'w' } },
      ),
      blind: await blindFor(store, [iso], year),
      notes: [
        warn('Плотность это не совет', 'Она говорит, что этот товар часто вывозят те же страны, что и уже имеющиеся у страны. Это связь, а не совет, что производить: спрос, издержки, логистику, пошлины и санкции метод не видит.'),
        ...(await preliminary(store, year)),
        ...(await mirrored(store, [iso], [year, year])),
      ],
      records: w.records,
      steps: {
        ...steps(w),
        calc: { text: `С преимуществом страна вывозит ${count(own, 'товар', 'товара', 'товаров')} из ${fmt(np, 0)}. Для остальных посчитана плотность` },
      },
    };
  },
  say({ columns: c }, p) {
    if (!c?.rows.length) return [];
    const by = (col: string) => [...c.rows.keys()].sort((a, b) => cell(c, b, col) - cell(c, a, col));
    const name = (i: number) => `«${c.rows[i].label}»`;
    const near3 = by('density').slice(0, 3);
    const close = by('density').slice(0, Math.max(20, Math.round(c.rows.length / 10)));
    const best = [...close].sort((a, b) => cell(c, b, 'pci') - cell(c, a, 'pci'))[0];
    return [
      `Ближе всего к нынешнему экспорту ${countryLabel(p.countries[0], 'g')}: ${and(near3.map((i) => `${name(i)} (плотность ${pct(cell(c, i, 'density'))})`))}.`,
      `Самый сложный из близких товаров ${name(best)}, его PCI ${fmt(cell(c, best, 'pci'), 2)}.`,
    ];
  },
};
