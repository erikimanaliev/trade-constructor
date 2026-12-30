import { describe, expect, it } from 'vitest';
import { diskStore } from '../scripts/node-store';
import { runRecipe } from '../src/engine/run';
import en from '../src/i18n/en.json';
import { VARS } from '../src/engine/model/vars';
import { close, papers, type Line } from '../verify/papers';

const line = (x: Partial<Line>): Line => ({ name: '', got: 0, want: 0, digits: 3, ...x });

describe('TC414: допуск в сверке со статьями', () => {
  it('число наблюдений, фирм и степени свободы обязаны совпасть точно', () => {
    expect(close(line({ got: 611, want: 611, digits: 0 }))).toBe(true);
    for (const [got, want] of [[612, 611], [18359, 18360], [141, 140], [24, 25]]) expect(close(line({ got, want, digits: 0 }))).toBe(false);
  });
  it('единица последнего знака прощается только разобранным строкам', () => {
    expect(close(line({ got: 0.7514, want: 0.752 }))).toBe(false);
    expect(close(line({ got: 0.7514, want: 0.752, slack: 1 }))).toBe(true);
    expect(close(line({ got: 0.7504, want: 0.752, slack: 1 }))).toBe(false);
  });
  it('таблицы статей и со строгим допуском сходятся, а послабление есть только у PPML из таблицы 3', async () => {
    const all = await papers();
    expect(all.flatMap((p) => p.lines.filter((l) => !close(l)))).toEqual([]);
    expect(all.filter((p) => p.lines.some((l) => l.slack)).map((p) => p.what)).toEqual(['Santos Silva и Tenreyro (2006): таблица 3, PPML без нулей', 'Santos Silva и Tenreyro (2006): таблица 3, PPML']);
  });
});

describe('TC415: страница «Сверка» обещает только то, что сверено', () => {
  it('о RESET сказано прямо, «всех чисел» больше нет', async () => {
    const { groups } = (await diskStore().json('checks.json')) as { groups: { rows: { what: string; note?: string }[] }[] };
    const rows = groups.flatMap((g) => g.rows).filter((r) => /PPML из таблиц 3 и 5/.test(r.what));
    expect(rows).toHaveLength(1);
    expect(rows[0].what).toMatch(/^Коэффициенты, стандартные ошибки и число наблюдений/);
    expect(rows[0].note).toContain('RESET');
  });
});

/* Ошибки сайта, которые нашла строгая проверка фраз. В реестре TC379-516 их нет */
describe('Найдено новой проверкой фраз', () => {
  const store = diskStore();
  const notes = async (id: string, p: object) => (await runRecipe(store, { v: 1, view: {}, mode: 'indicator', id, p } as never)).outcome.notes.map((n) => n.text.replaceAll('\u00a0', ' ')).join('\n');

  it('пропуски в торговле партнёра не приписаны выбранной стране', async () => {
    // Казахстан за 2022–2024 годы отчитался, поэтому его торговля с Беларусью известна
    const t = await notes('intensity', { countries: ['KAZ', 'KGZ', 'ARM', 'UZB', 'BLR', 'CHN'], partner: 'RUS', years: [2012, 2024], variant: 'own' });
    expect(t).not.toMatch(/Казахстан с Беларусью/);
    expect(await notes('rca-market', { countries: ['KGZ'], partner: 'RUS', years: [2012, 2024], level: 4 })).toMatch(/Россия с Беларусью \(2022–2024\)/);
  });
  it('у двух стран рядом сказано, о чьей торговле речь', async () => {
    expect(await notes('mutual', { countries: ['KAZ'], partner: 'UZB', years: [2012, 2024], variant: 'trade' })).toMatch(/Нет данных о торговле Узбекистана с Украиной/);
  });
  it('у разных переменных разные английские названия', () => {
    const t = en as Record<string, string>;
    for (const list of Object.values(VARS)) {
      const names = list.map((v) => t[v.label] ?? v.label);
      expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    }
  });
  it('в английском замечании о маленькой базе остался доллар', () => {
    const [, text] = Object.entries(en as Record<string, string>).find(([k]) => k.startsWith('База меньше 1{0}млн'))!;
    expect(text).toContain('$1{0}mn');
  });
});
