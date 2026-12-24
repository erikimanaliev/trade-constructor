const STEPS: [number, string][] = [[1e12, 'трлн'], [1e9, 'млрд'], [1e6, 'млн'], [1e3, 'тыс.']];

/** Для графиков моделей: доллары и людей показываем в тысячах, миллионах или миллиардах, остальное как есть. */
export function scaled(v: number[], unit: string | undefined, level: boolean): { v: number[]; div: number; label: string } {
  // единица приходит уже на языке сайта, а выражения сборка не переводит
  const what = unit?.match(/^(тыс\. |thousand )?(\$.*|чел\.|people)$/);
  if (!level || !what || what[2].startsWith('$ за')) return { v, div: 1, label: unit ?? '' };
  const base = what[1] ? 1e3 : 1;
  const top = Math.max(...v.map(Math.abs)) * base;
  const [size, word] = STEPS.find(([s]) => top >= 2 * s) ?? [1, ''];
  const div = size / base;
  return { v: v.map((a) => a / div), div, label: [word, what[2]].filter(Boolean).join(' ') };
}
