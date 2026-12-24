import { indicator } from '@/ui/engine';
import { decodeRecipe, encodeRecipe } from '@/engine/share';
import type { Recipe } from '@/engine/recipe';
import { back, en, t } from '@/i18n/t';
import { PRESET } from '@/presets';

const WORDS = new Set(['title', 'name', 'label', 'expr']);
/** Названия и формулы внутри рецепта. Если это слова самого сайта, они переходят на другой язык вместе с ним. */
function spoken<T>(v: T, to: (s: string) => string, key = ''): T {
  if (typeof v === 'string') return (WORDS.has(key) ? to(v) : v) as T;
  if (Array.isArray(v)) return v.map((x) => spoken(x, to, key)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, spoken(x, to, k)])) as T;
  return v;
}

/** Адрес той же страницы для русского сайта: английские названия готовых примеров возвращаются к русским. */
export function russianHash(hash: string): string {
  const recipe = hash.startsWith('#/k/') ? decodeRecipe(hash.slice(4)) : null;
  return recipe ? addressOf(spoken(recipe, back)) : hash;
}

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
  return { recipe: en() ? spoken(recipe, t) : recipe };
}

export const addressOf = (r: Recipe) => `#/k/${encodeRecipe(r)}`;
/** Полная ссылка «поделиться» */
export const linkOf = (r: Recipe) => new URL(addressOf(r), location.href).href;
