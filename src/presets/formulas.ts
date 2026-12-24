import type { Block, MacroBlock, Recipe, SeriesBlock, Sheet, TradeBlock, View } from '@/engine/recipe';

/** Примеры для режима «Своя формула»: с них начинают и меняют под себя. */
export interface Example {
  id: string;
  name: string;
  what: string;
  recipe: Extract<Recipe, { mode: 'formula' }>;
}

export const trade = (id: string, p: Partial<TradeBlock> = {}): TradeBlock => ({ id, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 2, ...p });
const macro = (id: string, code: string): MacroBlock => ({ id, kind: 'macro', who: 'this', code });
const series = (id: string, code: string): SeriesBlock => ({ id, kind: 'series', code });

const example = (id: string, name: string, what: string, expr: string, blocks: Block[], more: Partial<Sheet> & Pick<Sheet, 'countries'>, view: View = {}): Example => ({
  id,
  name,
  what,
  recipe: { v: 1, mode: 'formula', title: name, sheet: { years: [2012, 2024], blocks, expr, ...more }, view },
});

const AROUND = ['RUS', 'KAZ', 'UZB', 'KGZ', 'ARM', 'BLR'];

export const EXAMPLES: Example[] = [
  example(
    'per-person',
    'Экспорт на одного жителя',
    'Два разных источника в одной формуле: BACI и Всемирный банк',
    'A / B * 1000',
    [trade('A'), macro('B', 'SP.POP.TOTL')],
    { countries: ['CHN', ...AROUND], unit: { k: 'num', label: '$ на человека', digits: 0 } },
  ),
  example(
    'dependent-goods',
    'Доля импорта, где Китай даёт больше половины товара',
    'Условие для каждого из тысячи с лишним товаров, потом сумма',
    'СУММА(ЕСЛИ(A / B > 0,5; B; 0)) / СУММА(B)',
    [trade('A', { flow: 'm', partners: ['CHN'], by: 'product', level: 4 }), trade('B', { flow: 'm', by: 'product', level: 4 })],
    { countries: ['RUS', 'KAZ', 'UZB', 'KGZ', 'ARM'], unit: { k: 'share' } },
  ),
  example(
    'import-in-rubles',
    'Импорт России в рублях за 12 месяцев',
    'Месячные ряды Банка России: импорт умножен на курс',
    'СКОЛЬЗ(A * B; 12) * 12',
    [series('A', 'cbr.m'), series('B', 'fx.USD')],
    { countries: [], years: [2012, 2026], unit: { k: 'money', cur: 'rub' } },
  ),
  example(
    'faster-than-all',
    'Во сколько раз ввоз из Китая обогнал весь импорт',
    'Два ряда приведены к одному году и разделены друг на друга',
    'ИНДЕКС(A; 2015) / ИНДЕКС(B; 2015)',
    [trade('A', { flow: 'm', partners: ['CHN'] }), trade('B', { flow: 'm' })],
    { countries: AROUND },
  ),
  example(
    'real-import',
    'Импорт России в ценах 2012 года',
    'Стоимость, очищенная от цен индексом Фишера по шести знакам',
    'A / ФИШЕР(B; C; 5) * 100',
    [
      trade('A', { who: 'RUS', flow: 'm' }),
      trade('B', { who: 'RUS', flow: 'm', by: 'product', level: 6, weighed: true }),
      trade('C', { who: 'RUS', flow: 'm', by: 'product', level: 6, weight: true }),
    ],
    { countries: [], unit: { k: 'money', cur: 'usd' } },
  ),
  example(
    'overlap',
    'Насколько экспорт страны похож на российский',
    'Индекс сходства Фингера и Крейнина, собранный своими руками',
    'СУММА(МИН(ДОЛЯ(A); ДОЛЯ(B))) * 100',
    [trade('A', { by: 'product', level: 4 }), trade('B', { who: 'RUS', by: 'product', level: 4 })],
    { countries: ['KAZ', 'AZE', 'NOR', 'SAU', 'BRA', 'UZB'], unit: { k: 'index' } },
  ),
  example(
    'jumps',
    'Где экспорт скачет сильнее всего',
    'Стандартное отклонение годовых темпов роста',
    'СТОТКЛ_ЗА(РОСТ(A); 2013; 2024)',
    [trade('A')],
    { countries: ['g:cis', 'CHN'], unit: { k: 'pp' } },
    { chart: 'bar' },
  ),
];
