/** Договор между оценщиками и моделями: что подаётся на вход регрессии и что выходит. */
export type Cov =
  | { kind: 'classic' }
  | { kind: 'hc1' }
  | { kind: 'hc3' }
  /** Одна или две группировки ошибок (Кэмерон, Гельбах, Миллер) */
  | { kind: 'cluster'; by: ArrayLike<number>[] }
  /** Ньюи-Вест: наблюдения идут по порядку времени */
  | { kind: 'hac'; lags?: number }
  /** Дрисколл-Крей: панель с общими потрясениями */
  | { kind: 'dk'; time: ArrayLike<number>; lags?: number };

export interface Column {
  name: string;
  v: Float64Array;
}

export interface FitInput {
  y: Float64Array;
  x: Column[];
  method: 'ols' | 'ppml' | 'iv';
  /** По умолчанию константа есть, если нет фиксированных эффектов */
  constant?: boolean;
  fe?: { name: string; id: ArrayLike<number> }[];
  cov: Cov;
  /** iv: какие переменные эндогенны и чем их заменяют */
  endog?: string[];
  z?: Column[];
  /** ppml: предсказания похожей модели, с них расчёт сходится быстрее */
  start?: Float64Array;
}

export interface FitOut {
  names: string[];
  beta: number[];
  se: number[];
  /** t или z */
  stat: number[];
  p: number[];
  ci: [number, number][];
  vcov: number[][];
  n: number;
  /** Число параметров вместе с фиксированными эффектами */
  k: number;
  /** Степени свободы для t; Infinity, если распределение нормальное */
  df: number;
  r2: number;
  r2adj: number;
  /** R² после вычитания фиксированных эффектов */
  r2within: number;
  /** PPML: 1 - логарифм правдоподобия к модели из одной константы */
  r2pseudo?: number;
  ll: number;
  aic: number;
  bic: number;
  ssr: number;
  /** Совместная значимость всех переменных */
  wald?: { stat: number; df1: number; df2: number; p: number };
  fitted: Float64Array;
  resid: Float64Array;
  /** Номера наблюдений, которые остались после отсева одиночек и полностью разделённых нулей */
  used: Int32Array;
  dropped: string[];
  singletons: number;
  separated: number;
  /** ppml: номера исходных строк, которые отделили сами переменные, а не нулевая группа эффекта. Готовые пакеты находят такие не всегда */
  apart?: number[];
  /** ppml: переменные, у которых нет конечной оценки: без отделённых нулей они выражаются через остальные */
  endless?: string[];
  clusters?: number[];
  effects: { name: string; size: number }[];
  /**
   * iv: сила инструментов на первом шаге. f со стандартными ошибками модели; NaN, если групп меньше, чем инструментов.
   * eff это эффективная F (Montiel Olea, Pflueger, 2013) для одной переменной и устойчивых ошибок: обычная F там о силе не говорит.
   * Если заменяемых переменных несколько, f условная (Sanderson, Windmeijer, 2016): хватает ли инструментов на каждую отдельно
   */
  first?: { name: string; f: number; p: number; eff?: number }[];
  /** iv: сколько инструментов осталось, если убрать выраженные через эффекты и другие переменные */
  tools?: number;
  /** iv: имена этих инструментов */
  kept?: string[];
  /** iv: проверка лишних ограничений */
  overid?: { stat: number; df: number; p: number };
  /** iv: отличается ли оценка от обычного МНК (Дарбин, Ву, Хаусман) */
  endogeneity?: { stat: number; p: number };
  /** iv: предсказания первого шага для эндогенных переменных */
  hat?: Map<string, Float64Array>;
  converged: boolean;
  iterations: number;
}
