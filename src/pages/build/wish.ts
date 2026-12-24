import type { ChartKind, Recipe } from '@/engine/recipe';
import { indicator } from '@/ui/engine';

/** Какой график показать, если человек его ещё не выбирал. */
export const wishOf = (r: Recipe): ChartKind | undefined => (r.mode === 'indicator' ? indicator(r.id)?.chart : undefined);
