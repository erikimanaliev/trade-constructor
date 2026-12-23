import type { Explained } from './lang/explain';
import type { Outcome } from './outcome';
import type { Recipe } from './recipe';

/** Всё, что странице нужно от расчётов. В браузере это обёртка над воркером, в проверках прямой вызов. */
export interface Engine {
  run(r: Recipe, progress?: (text: string) => void): Promise<Outcome>;
  /** Как получилось число в строке row за период period */
  explain(r: Recipe, row: string, period: string): Promise<Explained>;
}
