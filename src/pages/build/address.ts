import { indicator } from '@/ui/engine';
import { decodeRecipe, encodeRecipe } from '@/engine/share';
import type { Recipe } from '@/engine/recipe';
import { PRESET } from '@/presets';

/** Рецепт показателя с настройками по умолчанию. */
export function ofIndicator(id: string): Recipe | null {
  const i = indicator(id);
  return i ? { v: 1, mode: 'indicator', id, p: { ...i.defaults }, view: { chart: i.chart } } : null;
}

/** Что открыть по адресу: готовый расчёт, показатель «i/rca» или рецепт из ссылки. */
export function readAddress(rest: string): { recipe: Recipe; broken?: boolean } {
  const base = ofIndicator('share')!;
  if (!rest) return { recipe: base };
  if (rest.startsWith('i/')) {
    const recipe = ofIndicator(rest.slice(2));
    return recipe ? { recipe } : { recipe: base, broken: true };
  }
  const preset = PRESET.get(rest);
  if (preset) return { recipe: { ...preset.recipe, preset: preset.id } as Recipe };
  const recipe = decodeRecipe(rest);
  if (!recipe || (recipe.mode === 'indicator' && !indicator(recipe.id))) return { recipe: base, broken: true };
  return { recipe };
}

export const addressOf = (r: Recipe) => `#/k/${encodeRecipe(r)}`;
/** Полная ссылка «поделиться» */
export const linkOf = (r: Recipe) => new URL(addressOf(r), location.href).href;
