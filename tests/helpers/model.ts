import type { Coef, FitColumn, ModelResult, Outcome } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import type { ExportMeta } from '@/export/sources';

/** Маленький готовый ответ модели: числа придуманы, проверяется только оформление файлов. */
export const META: ExportMeta = {
  link: 'https://example.org/#/k/abc', site: 'https://example.org/', date: '2026-12-24',
  passports: { sources: { wb: { released: '2026-12-16', checked: '2026-12-23', period: ['1990', '2025'] } }, baci: { version: '202601', hs: 'HS2012', years: [2012, 2024] } },
};

const coef = (name: string, label: string, beta: number, se: number, p: number, say?: string): Coef => ({ name, label, beta, se, stat: beta / se, p, ci: [beta - 1.96 * se, beta + 1.96 * se], say });
const col = (title: string, coefs: Coef[], extra: Partial<FitColumn> = {}): FitColumn => ({
  title, method: 'МНК', y: 'ln(торговля)', coefs, n: 28607, dropped: [], converged: true,
  stats: [{ label: 'Наблюдений', value: '28\u202f607' }, { label: 'R²', value: '0,658' }, { label: 'Стандартные ошибки', value: 'устойчивые к разному разбросу (HC1)' }], ...extra,
});

export const MODEL: ModelResult = {
  cols: [
    col('(1)', [coef('const', 'Константа', -40.2459, 0.3249, 0), coef('ln_dist', 'ln(расстояние)', -1.1607, 0.0206, 0, 'Если расстояние больше на 1 %, торговля в среднем меньше на 1,16 %.'), coef('fta', 'Торговое соглашение', 0.0041, 0.00012, 0.03)]),
    col('(2)', [coef('ln_dist', 'ln(расстояние)', -0.6249, 0.0527, 0), coef('fta', 'Торговое соглашение', 0.3312, 0.2, 0.0976)], { method: 'PPML', y: 'Торговля', dropped: ['ln(ВВП)'], stats: [{ label: 'Наблюдений', value: '45\u202f144' }, { label: 'Псевдо-R²', value: '0,940' }] }),
  ],
  tests: [
    { id: 'reset', name: 'Форма уравнения', h0: 'Форма уравнения выбрана верно', stat: 5.2, statName: 'F(1; 200)', p: 0.0237, say: 'Форма уравнения под вопросом.', ok: false },
    { id: 'adf', name: 'Единичный корень', h0: 'Ряд блуждает', stat: -2.1, statName: 'τ', p: null, crit: [{ level: 0.05, value: -2.86 }], say: 'Ряд похож на блуждание.', ok: null },
  ],
  fit: { x: [0.5, 100, 2000], y: [0.8, 90, 2500], label: ['Китай → Россия, 2019', 'Китай → Казахстан, 2019', 'Россия → Китай, 2019'], xLabel: 'Модель: торговля, тыс. $', yLabel: 'Факт: торговля, тыс. $', log: true },
  paths: [{ title: 'Отклик на событие, %', x: ['2020', '2021', '2022'], y: [-1, 0, 52], lo: [-5, 0, 27], hi: [3, 0, 81], mark: '2022' }],
  code: { py: 'import pandas as pd\nprint("a < b")\n', r: 'library(fixest)\n', stata: '' },
  data: { cols: ['exporter', 'importer', 'year', 'trade', 'ln_dist', 'fta'], rows: [['CHN', 'RUS', 2019, 54000, 8.6, 0], ['CHN', 'KAZ', 2019, null, 8.1, 0]] },
};

export const modelOutcome = (m: Partial<ModelResult> = {}): Outcome => ({
  title: 'Гравитационная модель торговли, 2019', say: ['Чем дальше страны, тем меньше они торгуют.'],
  notes: [{ level: 'warn', title: 'Это не причина', text: 'Модель показывает связь.' }],
  steps: { data: { text: '' }, filter: { text: '' }, calc: { text: '' }, view: { text: '' } }, sources: ['baci', 'gravity'],
  method: { formulas: [], where: [['X_ij', 'торговля, тыс. $']], text: ['Метод наименьших квадратов.'], limits: ['Нулевая торговля выпадает.'], refs: ['silva2006'] },
  gaps: [], records: 193913, model: { ...MODEL, ...m },
});
export const MODEL_RECIPE = { v: 1, view: {}, mode: 'model', model: { data: 'pairs' } } as unknown as Recipe;
