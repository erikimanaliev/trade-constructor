import { and, fmt, monthGen } from '../format';
import { eq, id, num, op, paren, row, sub, sup, text, type F } from '../formula';
import type { Method as MethodText } from '../outcome';
import type { FeKey, ModelSpec, Term } from '../recipe';
import { FE_NAME, SE_NAME, type Fitted } from './estimate';
import type { Frame } from './frame';
import { low, termLabel } from './terms';
import type { DataKind } from './types';
import { variable } from './vars';

/** Запись модели формулами и словами: её вставляют в методику статьи. */

const INDEX: Record<DataKind, string> = { pairs: 'ijt', panel: 'it', series: 't' };

/** Символ переменной с индексами и преобразованиями */
export function symbol(kind: DataKind, t: Term, single: boolean): F {
  const v = variable(kind, t.v);
  const [base, full] = v.sym ?? [(v.code ?? v.id).replace(/_/g, '').toUpperCase(), INDEX[kind]];
  // год в индексе не нужен, если он один
  const idx = single ? full.replace('t', '') : full;
  const lagged = t.lag && idx.includes('t') ? row(...(idx.length > 1 ? [id(idx.replace('t', '')), op(',')] : []), id('t'), op('−'), num(String(t.lag))) : id(idx);
  let f: F = idx ? sub(id(base), lagged) : id(base);
  if (t.ln) f = row(op('ln'), f);
  if (t.sq) f = sup(paren(f), num('2'));
  if (t.d) f = row(id('Δ'), f);
  if (t.by) f = row(f, op('·'), symbol(kind, t.by, single));
  return f;
}

const EFFECT: Record<FeKey, [string, string]> = { i: ['π', 'i'], j: ['χ', 'j'], t: ['λ', 't'], c: ['α', 'i'], it: ['π', 'it'], jt: ['χ', 'jt'], ij: ['μ', 'ij'] };

export function equation(f: Frame, m: Fitted): F {
  const single = f.kind === 'pairs' && f.span[0] === f.span[1];
  const idx = single ? 'ij' : INDEX[f.kind];
  const plus = (a: F[]) => a.flatMap((x, k) => (k ? [op('+'), x] : [x]));
  const xs = m.col.x.filter((t) => t.v !== 'season' && !dropped(m, t));
  const { method } = m.col;
  if (method === 'be' || method === 'fd') {
    // Уравнение для средних по стране или для изменений к прошлому году
    const over = (x: F): F => (method === 'fd' ? row(id('Δ'), x) : row(text('сред'), paren(x)));
    const parts = [
      ...(method === 'be' ? [sub(id('β'), num('0'))] : []),
      ...xs.map((t, k) => row(sub(id('β'), num(String(k + 1))), op('·'), over(symbol(f.kind, t, single)))),
      ...m.fe.map((k) => sub(id(EFFECT[k][0]), id(EFFECT[k][1]))),
      over(sub(id('ε'), id(idx))),
    ];
    return eq(over(symbol(f.kind, m.col.y, single)), row(...plus(parts)));
  }
  const right: F[] = [];
  if (!m.fe.length || method === 're') right.push(sub(id('β'), num('0')));
  xs.forEach((t, k) => right.push(row(sub(id('β'), num(String(k + 1))), symbol(f.kind, t, single))));
  if (m.col.x.some((t) => t.v === 'season')) right.push(sub(id('γ'), id('m')));
  for (const k of m.fe) right.push(sub(id(EFFECT[k][0]), id(EFFECT[k][1])));
  if (method === 're') right.push(sub(id('u'), id(f.kind === 'pairs' ? 'ij' : 'i')));
  const y = symbol(f.kind, m.col.y, single);
  if (m.col.method === 'ppml') return eq(y, row(op('exp'), paren(...plus(right)), op('·'), sub(id('ε'), id(idx))));
  return eq(y, row(...plus([...right, sub(id('ε'), id(idx))])));
}

/** Первый шаг двухшагового МНК: заменяемая переменная через инструменты и остальные переменные */
function firstStep(f: Frame, m: Fitted): F[] {
  const single = f.kind === 'pairs' && f.span[0] === f.span[1];
  const idx = single ? 'ij' : INDEX[f.kind];
  const swapped = (m.out.first ?? []).map((x) => m.d.terms.get(x.name)!);
  const others = m.col.x.filter((t) => t.v !== 'season' && !dropped(m, t) && !swapped.includes(t));
  const right = [...m.d.z.map((z) => m.d.terms.get(z.name)!), ...others].map((t, k) => row(sub(id('δ'), num(String(k + 1))), symbol(f.kind, t, single)));
  if (!m.fe.length) right.unshift(sub(id('δ'), num('0')));
  if (m.col.x.some((t) => t.v === 'season')) right.push(sub(id('θ'), id('m')));
  for (const k of m.fe) right.push(sub(id(EFFECT[k][0]), id(EFFECT[k][1])));
  right.push(sub(id('u'), id(idx)));
  return swapped.map((t) => eq(symbol(f.kind, t, single), row(...right.flatMap((x, k) => (k ? [op('+'), x] : [x])))));
}

const dropped = (m: Fitted, t: Term) => m.out.dropped.some((n) => m.d.terms.get(n) === t);

export function describe(f: Frame, spec: ModelSpec, fits: Fitted[], names: Record<string, string>): MethodText {
  const seen = new Set<string>();
  const formulas: MethodText['formulas'] = [];
  fits.forEach((m, k) => {
    const e = equation(f, m);
    const key = JSON.stringify(e);
    if (!seen.has(key)) formulas.push({ title: fits.length > 1 ? `Столбец ${k + 1}` : undefined, f: e });
    seen.add(key);
    if (m.col.method === 'iv') for (const f1 of firstStep(f, m)) formulas.push({ title: `${fits.length > 1 ? `Столбец ${k + 1}, п` : 'П'}ервый шаг`, f: f1 });
  });
  const single = f.kind === 'pairs' && f.span[0] === f.span[1];
  const where = new Map<string, string>();
  for (const m of fits)
    for (const t of [m.col.y, ...m.col.x, ...(m.col.instruments ?? [])]) {
      for (let u: Term | undefined = t; u; u = u.by) {
        if (u.v === 'season') continue;
        const v = variable(f.kind, u.v);
        const plain = symbol(f.kind, { v: u.v }, single);
        const key = plainText(plain);
        if (!where.has(key)) where.set(key, `${names[u.v] ? `событие «${names[u.v]}»` : low(v.label)}${v.unit ? `, ${v.unit}` : ''}`);
      }
    }
  const effects = [...new Set(fits.flatMap((m) => m.fe))];
  for (const k of effects) where.set(`${EFFECT[k][0]}_${EFFECT[k][1]}`, `фиксированный эффект: ${FE_NAME[f.kind][k]}`);
  if (f.kind === 'pairs') where.set(single ? 'i, j' : 'i, j, t', single ? 'экспортёр и импортёр' : 'экспортёр, импортёр и год');
  else if (f.kind === 'panel') where.set('i, t', 'страна и год');
  else where.set('t', 'месяц');
  if (fits.some((m) => m.col.method === 're')) where.set(f.kind === 'pairs' ? 'u_ij' : 'u_i', `случайный эффект: постоянное отличие ${f.kind === 'pairs' ? 'пары' : 'страны'}, не связанное с переменными`);
  if (fits.some((m) => m.col.method === 'be')) where.set('сред', `среднее ${f.kind === 'pairs' ? 'пары' : 'страны'} за все годы`);
  if (fits.some((m) => m.col.method === 'fd' || m.col.x.some((t) => t.d) || m.col.y.d)) where.set('Δ', f.kind === 'series' ? 'изменение к прошлому месяцу' : 'изменение к прошлому году');
  where.set('ε', 'случайная ошибка');
  if (fits.some((m) => m.col.method === 'iv')) where.set('u', 'случайная ошибка первого шага');
  return { formulas, where: [...where], text: steps(f, spec, fits, names), limits: [], refs: literature(f, fits) };
}

function plainText(f: F): string {
  if (f.t === 'sub') return `${plainText(f.a)}_${plainText(f.b)}`;
  return 'v' in f ? f.v : '';
}

/** Работы, на которые ссылаются, когда берут эти методы */
function literature(f: Frame, fits: Fitted[]): string[] {
  const some = (test: (m: Fitted) => boolean) => fits.some(test);
  return [
    ...(f.kind === 'pairs' ? ['anderson2003', 'head2014', 'yotov2016'] : []),
    ...(some((m) => m.col.method === 'ppml') ? ['silva2006', 'correia2020'] : []),
    ...(some((m) => m.col.method === 'iv') ? ['staiger1997', 'hausman1978'] : []),
    ...(some((m) => m.col.method === 're') ? ['swamy1972', 'hausman1978', 'mundlak1978'] : []),
    ...(some((m) => !!m.panel) ? ['wooldridge2010'] : []),
    ...(some((m) => m.col.se === 'hac') ? ['newey1987'] : []),
    ...(some((m) => m.col.se === 'dk') ? ['driscoll1998'] : []),
    ...(some((m) => m.cluster.length > 1) ? ['cameron2011'] : []),
    ...(some((m) => m.turns.size > 0) ? ['lind2010'] : []),
  ];
}

const HOW: Record<string, string> = {
  ols: 'Метод наименьших квадратов подбирает коэффициенты так, чтобы сумма квадратов отклонений была наименьшей.',
  ppml: 'PPML (псевдомаксимальное правдоподобие Пуассона) оценивает модель в исходных долларах, поэтому нулевая торговля остаётся в расчёте, а разный разброс у крупных и мелких наблюдений не смещает коэффициенты.',
  iv: 'Двухшаговый МНК: сначала переменную, которая сама зависит от результата, предсказывают инструментами, потом в модель ставят предсказание.',
  re: 'Модель со случайными эффектами считает постоянные отличия стран или пар случайными и не связанными с переменными. Из каждого числа вычитается доля θ среднего по стране, поэтому работают и изменения во времени, и различия между странами. θ получена по методу Свами и Ароры. Если у стран разное число лет, пакет plm в R берёт другую формулу для разброса, поэтому его числа немного отличаются. Сайт считает как xtreg в Stata и linearmodels в Python.',
  be: 'Модель «между странами» сравнивает средние за все годы, а изменения во времени не использует. Каждая страна или пара это одно наблюдение с одинаковым весом.',
  fd: 'Первые разности: вместо уровней берутся изменения к прошлому году, поэтому всё постоянное у страны исчезает. Константы нет. Если соседнего года нет, изменение не считается.',
};

function steps(f: Frame, spec: ModelSpec, fits: Fitted[], names: Record<string, string>): string[] {
  const out: string[] = [];
  const [a, b] = f.span;
  if (f.kind === 'pairs') {
    out.push(
      `Наблюдение это торговля одной страны с другой${a === b ? ` за ${a} год` : ` за один год, период ${a}–${b}`}. Потоки взяты из BACI, расстояния и признаки пар из базы Gravity (CEPII), ВВП и население из данных Всемирного банка.`,
      'Если пара стран не торговала, но хотя бы одна из них отчиталась, в расчёт идёт ноль. Если не отчитался никто, пара за этот год исключена.',
      ...(spec.sample.long ? [] : ['Отчёт в кодах старше 2012 года в BACI этой версии не входит, поэтому считается, что его нет.']),
    );
  } else if (f.kind === 'panel') out.push(`Наблюдение это страна за один год, период ${a}–${b}. Пропуски не заполняются: строка без данных хотя бы по одной переменной в столбец не входит.`);
  else out.push(`Наблюдение это один месяц, период с ${monthGen(f.period(f.inside.indexOf(1)))} по ${f.label(f.n - 1)} года.`);
  for (const k of new Set(fits.map((m) => m.col.method))) out.push(HOW[k]);
  fits.forEach((m, k) => {
    if (m.col.method !== 'iv') return;
    const label = (t: Term) => `«${termLabel(f.kind, t, names)}»`;
    out.push(
      `${fits.length > 1 ? `Столбец ${k + 1}: п` : 'П'}еременную ${and((m.out.first ?? []).map((x) => label(m.d.terms.get(x.name)!)))} заменяют инструменты ${and(m.d.z.map((z) => label(m.d.terms.get(z.name)!)))}. F первого шага проверяет, что все инструменты вместе связаны с ней, с теми же стандартными ошибками, что и в таблице. ${m.out.overid ? `Согласованность лишних инструментов проверяет тест ${m.col.se === 'classic' ? 'Саргана' : 'Хансена'}. ` : ''}Тест Дарбина, Ву и Хаусмана проверяет, отличается ли оценка от обычного МНК. R² для этого метода не показываем: он не говорит о качестве модели и бывает отрицательным.`,
    );
  });
  const effects = [...new Set(fits.flatMap((m) => m.fe))];
  if (effects.length)
    out.push(
      `Фиксированные эффекты (${and(effects.map((k) => FE_NAME[f.kind][k]!))}) убирают всё, что у этой группы постоянно, даже если мы этого не измеряем. Они вычитаются из переменных перед оценкой, результат такой же, как с отдельной переменной на каждую группу.`,
    );
  if (fits.some((m) => m.col.method === 're'))
    out.push('Тест Хаусмана сравнивает случайные эффекты с фиксированными. Обычный вариант верен при независимых ошибках с одним разбросом. Устойчивый добавляет в модель средние переменных по стране или паре и проверяет, что они лишние, с ошибками, сгруппированными по стране или паре.');
  for (const s of new Set(fits.map((m) => m.col.se))) {
    const m = fits.find((x) => x.col.se === s)!;
    if (s === 'cluster') out.push(`Стандартные ошибки сгруппированы (${and(m.cluster.map((k) => FE_NAME[f.kind][k]!))}): внутри группы ошибки могут быть связаны между собой как угодно. Поправка на малое число групп как в fixest и pyfixest.`);
    else if (s === 'hac') out.push(`Стандартные ошибки Ньюи-Веста: учитывают разный разброс и связь соседних месяцев, окно ${m.col.lags ?? 'по правилу 4(T/100)^(2/9)'}.`);
    else if (s === 'dk') out.push('Стандартные ошибки Дрисколла-Края: учитывают общие для всех стран потрясения и связь соседних лет. Значимость берётся по распределению Стьюдента с n − k степенями свободы, как в пакете linearmodels. Некоторые программы берут число лет минус один, и тогда p немного другое.');
    else out.push(`Стандартные ошибки ${SE_NAME[s]}.`);
  }
  if (fits.some((m) => m.turns.size > 0)) out.push('Форму U или перевёрнутую U проверяет тест Линда и Мелума: наклон у нижнего и у верхнего края данных должен значимо отличаться от нуля и иметь разные знаки.');
  const lost = fits.map((m) => m.d.lost.reduce((s, l) => s + l.n, 0) + f.lost.reduce((s, l) => s + l.n, 0));
  if (Math.max(...lost) > 0) out.push(`Из-за пропусков, нулей под логарифмом и отбора в столбцы не вошло ${and(fits.map((_, k) => fmt(lost[k], 0)))} строк.`);
  void spec;
  return out;
}

export { termLabel, text };
