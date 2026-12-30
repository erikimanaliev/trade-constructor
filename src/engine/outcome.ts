import type { Swap } from './swap';
import type { Axis, Dimension, Gap } from './data/grid';
import type { F } from './formula';
import type { Unit } from './unit';

/** Готовый ответ расчёта: его рисует страница, выгружают Excel и Word, проверяет независимый скрипт. */
export interface Note {
  /** stop: вывод из этих данных делать нельзя */
  level: 'info' | 'warn' | 'stop';
  /** Одна мысль в нескольких словах */
  title: string;
  text: string;
  /** Чем заменить слабое место: кнопки рядом с предупреждением */
  swap?: Swap[];
}

export interface Row {
  id: string;
  label: string;
  /** Страна, для которой посчитана строка */
  country?: string;
  /** Партнёр, товар или составляющая */
  item?: string;
}

/** Ряды по времени: строки × периоды. */
export interface TableResult {
  axis: Axis;
  dim: Dimension;
  rows: Row[];
  y: Float64Array;
  unit: Unit;
}

/** Срез: строки × несколько разных показателей. Например товары с близостью, сложностью и RCA. */
export interface ColumnsResult {
  rows: Row[];
  cols: { id: string; label: string; unit: Unit; what?: string }[];
  /** rows × cols, построчно */
  y: Float64Array;
  /** Столбцы для точечного графика: ось x, ось y, размер */
  scatter?: { x: string; y: string; size?: string };
  /** Столбец, по которому отсортировано */
  sort: string;
  /** Что рисуют столбцы, если это не тот столбец, по которому стоят строки */
  bar?: string;
  /** Столбцы со словами: крупнейший поставщик, группа товара. По одному значению на строку */
  texts?: { id: string; label: string; v: string[] }[];
}

/** Литература и документы, на которые опирается метод. Описания лежат в src/engine/catalog/refs.ts */
export type RefId = string;

export interface Method {
  formulas: { title?: string; f: F }[];
  /** Обозначения: символ и что он значит */
  where: [string, string][];
  /** Как считали, по шагам, простыми словами */
  text: string[];
  limits: string[];
  refs: RefId[];
}

export type SourceId = 'baci' | 'wb' | 'cbr' | 'comtrade' | 'gravity' | 'macmap' | 'brent';

/** Промежуточный результат шага: строка под шагом конструктора. */
export interface StepInfo {
  text: string;
  /** Маленький график: ряд чисел */
  spark?: number[];
}

/** Полоса значений с названием: «до 1 000: низкая концентрация». Рисуется на графике тонкой линией. */
export interface Band {
  from: number;
  to: number;
  label: string;
}

export interface Coef {
  name: string;
  label: string;
  beta: number;
  se: number;
  stat: number;
  p: number;
  ci: [number, number];
  /** Что значит этот коэффициент словами */
  say?: string;
  /** Отдельно не читается: рядом в модели квадрат, логарифм или произведение той же переменной */
  joint?: boolean;
}

export interface FitColumn {
  title: string;
  method: string;
  y: string;
  coefs: Coef[];
  /** Строки под таблицей: число наблюдений, R², фиксированные эффекты, вид ошибок */
  stats: { label: string; value: string }[];
  n: number;
  dropped: string[];
  converged: boolean;
  /** Коинтеграция: какая доля отклонения исчезает за месяц, со знаком минус */
  speed?: number;
}

export interface TestResult {
  id: string;
  name: string;
  /** Что проверяем: нулевая гипотеза словами */
  h0: string;
  stat: number;
  statName: string;
  p: number | null;
  /** Критические значения, если p-value точно не считается */
  crit?: { level: number; value: number }[];
  /** Решение простыми словами */
  say: string;
  /** true: для модели всё в порядке, false: есть проблема, null: просто сведения */
  ok: boolean | null;
}

export interface ModelResult {
  cols: FitColumn[];
  tests: TestResult[];
  /** Факт против модели: не больше нескольких тысяч точек */
  fit?: { x: number[]; y: number[]; label: string[]; xLabel: string; yLabel: string; log: boolean; /** Сколько наблюдений с нулём не попало на логарифмическую шкалу */ hidden?: number; };
  /** Самые большие расхождения с моделью */
  gaps?: ColumnsResult;
  /** Отклики во времени: импульсные функции или событие по годам, с доверительной полосой */
  paths?: { title: string; x: string[]; y: number[]; lo: number[]; hi: number[]; mark?: string; /** Место каждой точки на оси, если шаг между ними разный: год или квантиль */ at?: number[]; /** Место отметки, даже если точки за этот год нет */ markAt?: number; /** Что по оси, если это не время */ over?: string; /** Как называется линия и полоса, если это не оценка с интервалом */ name?: string; band?: string; /** Вторые линии для сравнения */ also?: { label: string; y: number[] }[] }[];
  /** Таблицы метода, каждая на своей вкладке */
  tables?: { tab: string; title: string; t: ColumnsResult }[];
  /** Код, который повторяет расчёт */
  code: { py: string; r: string; stata: string };
  /** Таблица данных модели для выгрузки */
  data: { cols: string[]; rows: (string | number | null)[][]; /** Сколько строк в полной таблице, если здесь только начало */ total?: number };
}

export interface Outcome {
  title: string;
  /** Название, которое составил бы сайт: нужно, когда своё название стёрли */
  auto?: string;
  /** Главное словами: одно-три предложения */
  say: string[];
  notes: Note[];
  steps: { data: StepInfo; filter: StepInfo; calc: StepInfo; view: StepInfo };
  sources: SourceId[];
  /** Посчитано по длинному ряду BACI, в кодах 1992 года */
  long?: boolean;
  method: Method;
  bands?: Band[];
  gaps: Gap[];
  /** Сколько записей источника сложено */
  records: number;
  table?: TableResult;
  columns?: ColumnsResult;
  model?: ModelResult;
}
