import type { Recipe } from '../engine/recipe';

export type PresetGroup = 'russia' | 'cis' | 'structure' | 'econ';

/** Готовый расчёт на стартовой странице: вопрос, на который он отвечает, и рецепт, который можно менять. */
export interface Preset {
  id: string;
  group: PresetGroup;
  /** Вопрос человеческим языком: «Насколько Россия зависит от Китая?» */
  question: string;
  /** Одна строка о методе: «Доля Китая в импорте по группам товаров» */
  lead: string;
  tags: string[];
  /** Чего этот расчёт не доказывает */
  careful?: string;
  recipe: Recipe;
}

export const PRESET_GROUPS: { id: PresetGroup; name: string; text: string }[] = [
  { id: 'russia', name: 'Россия', text: 'Партнёры, цены, валюта расчётов' },
  { id: 'cis', name: 'СНГ и Китай', text: 'Потоки, специализация, возможный реэкспорт' },
  { id: 'structure', name: 'Структура и сложность', text: 'Что вывозят страны и что могли бы' },
  { id: 'econ', name: 'Эконометрика', text: 'Гравитация, панели, временные ряды' },
];
