import type { Flow } from './data/trade';
import type { Level } from './products';
import type { Unit } from './unit';

/**
 * Рецепт: всё, что человек выбрал в конструкторе. Им делятся ссылкой, из него собирается методика.
 *
 * Внутри рецепта лежит граф: блоки данных и формулы это вершины, ссылки A, B, C в формулах это стрелки.
 * Сейчас его показывают шаги сверху вниз, на втором этапе тот же граф откроется схемой с нодами.
 *
 * Страны: 'RUS'; 'g:cis' это все страны группы по отдельности; 'u:cis' это группа как одно целое; 'all' это весь список.
 * Товары: '87', '8703', '870323' или 'b:food' (укрупнённая группа).
 */
export interface TradeBlock {
  id: string;
  kind: 'trade';
  /** 'this': страна, для которой считаем; 'world': весь мир; или конкретная страна */
  who: string;
  flow: Flow;
  /** Пусто: все партнёры. Можно 'this'. */
  partners: string[];
  exceptPartners: string[];
  products: string[];
  exceptProducts: string[];
  by: 'total' | 'partner' | 'product';
  level: Level;
  /** Тонны вместо долларов */
  weight?: boolean;
  /** Доллары, но только по поставкам с известным весом: эту стоимость делят на вес, чтобы получить цену */
  weighed?: boolean;
}

/** Показатель Всемирного банка по стране за год. Деньги приводятся к тысячам долларов. */
export interface MacroBlock {
  id: string;
  kind: 'macro';
  who: string;
  code: string;
}

/** Месячный ряд: торговля России по данным ЦБ, курсы, ключевая ставка, валюта расчётов, нефть. */
export interface SeriesBlock {
  id: string;
  kind: 'series';
  code: string;
}

/** Что о торговле сообщила сама страна (UN Comtrade): нужно, чтобы сравнить две стороны и увидеть свежие месяцы. */
export interface ReportedBlock {
  id: string;
  kind: 'reported';
  who: string;
  flow: 'x' | 'm';
  /** Страна или 'world' */
  partner: string;
  /** Группы из двух знаков, пусто: все */
  products: string[];
  by: 'total' | 'product';
  freq: 'year' | 'month';
}

/** Промежуточная формула, на которую можно ссылаться дальше. */
export interface CalcBlock {
  id: string;
  kind: 'calc';
  expr: string;
  name?: string;
}

export type Block = TradeBlock | MacroBlock | SeriesBlock | ReportedBlock | CalcBlock;

/** Лист расчёта: в него раскладывается любой показатель каталога, его же человек пишет сам. */
export interface Sheet {
  /** Для каких стран считать. Пусто, если в блоках нет 'this' */
  countries: string[];
  years: [number, number];
  /** Считать по длинному ряду BACI (ГС 1992, с 1995 года). Ставит withYears, если первый год раньше 2012 */
  long?: boolean;
  blocks: Block[];
  /** Формула ответа */
  expr: string;
  /** Единица ответа, если её нельзя вывести из формулы */
  unit?: Unit;
}

/** Настройки показателя из каталога. Каждый показатель берёт только нужные ему. */
export interface Params {
  countries: string[];
  years: [number, number];
  /** Считать по длинному ряду BACI (ГС 1992, с 1995 года). Ставит withYears, если первый год раньше 2012 */
  long?: boolean;
  flow?: Flow;
  by?: 'total' | 'partner' | 'product';
  level?: Level;
  partners?: string[];
  exceptPartners?: string[];
  products?: string[];
  exceptProducts?: string[];
  /** Вторая страна: с кем торгует или с кем сравниваем */
  partner?: string;
  /** Группа стран, например 'eaeu' */
  region?: string;
  /** Страна назначения в цепочке реэкспорта */
  dest?: string;
  n?: number;
  base?: number;
  lag?: number;
  /** Во сколько раз цена может измениться за год, чтобы товар остался в индексе */
  cut?: number;
  /** Разновидность: обычный, нормированный и так далее */
  variant?: string;
}

/** Переменная модели: код из набора данных и преобразование. */
export interface Term {
  v: string;
  /** Логарифм */
  ln?: boolean;
  /** Квадрат: для зависимостей в форме U */
  sq?: boolean;
  /** Изменение к прошлому периоду */
  d?: boolean;
  lag?: number;
  /** Произведение с другой переменной */
  by?: Term;
}

export type Method = 'ols' | 'ppml' | 'iv' | 're' | 'be' | 'fd' | 'gmm' | 'qr';
/** i экспортёр, j импортёр, t период, c страна; it, jt, ij сочетания */
export type FeKey = 'i' | 'j' | 't' | 'c' | 'it' | 'jt' | 'ij';
export type SeKind = 'classic' | 'hc1' | 'hc3' | 'cluster' | 'hac' | 'dk';

/** Один столбец таблицы регрессии. */
export interface ModelColumn {
  name?: string;
  y: Term;
  x: Term[];
  method: Method;
  fe: FeKey[];
  se: SeKind;
  /** По чему группируются ошибки: 'ij', 'i', 'j', 'c' или два сразу */
  cluster?: FeKey[];
  /** Лаги для ошибок Ньюи-Веста и Дрисколла-Крея; пусто: по правилу 4(T/100)^(2/9) */
  lags?: number;
  /** Инструменты для метода iv и переменные, которые ими заменяются */
  instruments?: Term[];
  endogenous?: string[];
  /** Квантиль для метода qr, от 0 до 1; пусто: 0,5 */
  tau?: number;
  /** Метод gmm: системный вариант, сколько прошлых уровней в инструментах, отдельный инструмент на каждый год */
  gmm?: { system?: boolean; depth?: number; wide?: boolean };
}

export interface Sample {
  years: [number, number];
  /** Считать по длинному ряду BACI (ГС 1992, с 1995 года). Ставит withYears, если первый год раньше 2012 */
  long?: boolean;
  /** Пары стран: экспортёры и импортёры, пусто: все */
  from?: string[];
  to?: string[];
  /** Панель стран */
  countries?: string[];
  /** Укрупнённые группы товаров для пар стран */
  goods?: string[];
  /** Отбросить страны, где жителей меньше стольких миллионов */
  minPop?: number;
  /** Отрезок месячного ряда: '2015-01' */
  months?: [string, string];
}

export type SeriesTask = 'reg' | 'unitroot' | 'coint' | 'granger' | 'var' | 'ardl' | 'break' | 'forecast';
/** Для панели стран: обычная регрессия или синтетический контроль */
export type PanelTask = 'synth';

export interface ModelSpec {
  /** pairs: страна-страна-год; panel: страна-год; series: месяцы */
  data: 'pairs' | 'panel' | 'series';
  sample: Sample;
  cols: ModelColumn[];
  /** Что именно делаем: проверки месячных рядов или синтетический контроль для панели */
  task?: SeriesTask | PanelTask;
  /** Синтетический контроль: сравнивать отклонения от среднего, каких стран не брать */
  /** Прогноз: на скольких последних месяцах проверять, не учитывать сезонность */
  forecast?: { hold?: number; plain?: boolean };
  control?: { shift?: boolean; without?: string[] };
  /** Событие: с какого года и для каких пар или стран считать его действующим */
  event?: { year: number; /** Для месячных рядов: месяц от 1 до 12, пусто это январь */ month?: number; from?: string[]; to?: string[]; countries?: string[]; label: string };
  /** Для каких стран показать факт против модели, пусто: СНГ и Китай */
  focus?: string[];
}

export type ChartKind = 'line' | 'area' | 'share' | 'bar' | 'heat' | 'scatter' | 'table' | 'coef' | 'fit' | 'irf';

export interface View {
  chart?: ChartKind;
  /** Сколько строк показать, остальные уходят в «прочие» или скрываются */
  top?: number;
  /** Выбранные вручную строки */
  rows?: string[];
  /** Период для столбцов и таблиц */
  at?: string;
  log?: boolean;
}

interface Common {
  v: 1;
  title?: string;
  /** Из какого пресета сделан */
  preset?: string;
  view: View;
}

export type Recipe = Common & ({ mode: 'indicator'; id: string; p: Params } | { mode: 'formula'; sheet: Sheet } | { mode: 'model'; model: ModelSpec });

/** Что нужно пересчитать: внешний вид и название на числа не влияют. */
export const runKey = (r: Recipe) => JSON.stringify(r.mode === 'indicator' ? [r.id, r.p] : r.mode === 'formula' ? r.sheet : r.model);

/**
 * Рецепт для файла: числа от расчёта, который сейчас на экране, а вид и название такие, как видит человек.
 * Название можно поменять без пересчёта, и тогда в рецепте расчёта ещё прежнее.
 */
export function asShown(done: Recipe, now: Recipe): Recipe {
  const same = runKey(done) === runKey(now);
  return { ...done, view: now.view, title: same ? now.title : done.title } as Recipe;
}
