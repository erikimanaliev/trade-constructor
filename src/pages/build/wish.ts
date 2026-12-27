import type { ChartKind, Recipe } from '@/engine/recipe';
import { INDICATOR } from '@/engine/catalog';

/** Какой график показать, если человек его ещё не выбирал. */
export const wishOf = (r: Recipe): ChartKind | undefined => (r.mode === 'indicator' ? INDICATOR.get(r.id)?.chart : undefined);
