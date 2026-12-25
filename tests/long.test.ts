import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { INDICATOR } from '@/engine/catalog';
import type { Columns, Store } from '@/engine/data/store';
import { loadGrid, readReporting, silentPair } from '@/engine/data/trade';
import { checkGoods, longNotes, longStore, settle, storeOf, within, withYears } from '@/engine/long';
import { inClub } from '@/engine/model/members';
import { loadMonths } from '@/engine/model/months';
import type { Params, Recipe } from '@/engine/recipe';
import { runRecipe } from '@/engine/run';
import { decodeRecipe, encodeRecipe } from '@/engine/share';
import { applySwap, better, betterFor } from '@/engine/swap';
import { sourceLines } from '@/export/sources';
import { diskStore } from '../scripts/node-store';
import { CODES, miniFiles, miniStore, type Row } from './helpers/mini';

const trade = (p: Partial<Params>): Recipe => ({ v: 1, view: {}, mode: 'indicator', id: 'trade', p: { ...INDICATOR.get('trade')!.defaults, countries: ['KGZ'], flow: 'x', ...p } });
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

/** Два ряда рядом: в длинном за те же страны и товар другие числа, поэтому видно, какой из них взят. */
const at = (year: number, v: number): Row => ['KGZ', 'RUS', 610910, year, v, 1];
function two(): Store & { asked: string[] } {
  const files = miniFiles([at(2012, 100), at(2013, 110), at(2014, 120)]);
  // В mini годы отсчитаны от 2012, поэтому 1995 год длинного ряда это тот же нулевой год
  for (const [path, v] of miniFiles([at(2012, 7), at(2013, 8), at(2014, 9)])) if (path.startsWith('baci/')) files.set(`baci/long/${path.slice(5)}`, v);
  files.set('baci/long/meta.json', { version: 'mini', hs: 'HS1992', years: [1995, 1997], baseYear: 1995 });
  files.set('baci/long/thin.json', { KGZ: { x: { 1995: 0.4, 1996: 0.6 } } });
  const all = Object.values(CODES);
  files.set('refs/reporting.json', { years: { 1995: all, 1996: all, 1997: all, 2012: all, 2013: all, 2014: all }, old: { 2012: [CODES.KGZ] } });
  return miniStore(files as Map<string, Columns | object>);
}

describe('какой ряд взять', () => {
  test('раньше 2012 года длинный, с 2012 года обычный; пометка снимается вместе с годами', () => {
    expect(withYears({ years: [2012, 2024] }, [2005, 2024])).toEqual({ years: [2005, 2024], long: true });
    expect(withYears({ years: [2005, 2024], long: true }, [2012, 2024])).toEqual({ years: [2012, 2024] });
    expect(settle({ years: [2000, 2010] as [number, number] })).toEqual({ years: [2000, 2010], long: true });
    // Длинный ряд, выбранный нарочно для поздних лет, правка не сбрасывает
    expect(settle({ years: [2012, 2020] as [number, number], long: true })).toEqual({ years: [2012, 2020], long: true });
  });
  test('меняются только адреса BACI', async () => {
    const s = two();
    expect(storeOf(s, trade({ years: [2012, 2014] }))).toBe(s);
    const long = longStore(s);
    await Promise.all([long.json('baci/meta.json'), long.json('cbr/fx.json'), long.has('baci/thin.json')]);
    expect(s.asked).toEqual(['baci/long/meta.json', 'cbr/fx.json']);
  });
  test('расчёт целиком идёт по одному ряду', async () => {
    const early = (await runRecipe(two(), trade({ years: [1995, 1997], long: true }))).outcome;
    const late = (await runRecipe(two(), trade({ years: [2012, 2014] }))).outcome;
    expect([...early.table!.y]).toEqual([7, 8, 9]);
    expect([...late.table!.y]).toEqual([100, 110, 120]);
    expect([early.long, late.long]).toEqual([true, undefined]);
  });
  test('ссылка хранит ряд, а старая ссылка без пометки открывает прежний расчёт', () => {
    const r = trade({ years: [2000, 2024], long: true });
    expect(decodeRecipe(encodeRecipe(r))).toEqual(r);
    const old = decodeRecipe(encodeRecipe(trade({ years: [2012, 2024] })));
    expect(old?.mode === 'indicator' && 'long' in old.p).toBe(false);
  });
});

test('в списке источников назван тот ряд, по которому шёл расчёт', () => {
  const p = { sources: {}, baci: { version: '202601', hs: 'HS2012', years: [2012, 2024] as [number, number], long: { hs: 'HS1992', years: [1995, 2024] as [number, number] } } };
  expect(JSON.stringify(sourceLines(['baci'], p, [], true))).toMatch(/1992/);
  expect(JSON.stringify(sourceLines(['baci'], p))).not.toMatch(/1992/);
});

describe('пропуск не ноль', () => {
  test('в длинном ряду отчёты в старых кодах считаются отчётами', async () => {
    const s = two();
    expect((await readReporting(s)).years[2012]).not.toContain(CODES.KGZ);
    const long = await readReporting(longStore(s));
    expect(long.years[2012]).toContain(CODES.KGZ);
    expect(long.old).toBeUndefined();
  });
  test('Черногория до 2006 года внутри Сербии и Черногории: её торговля неизвестна, а не нулевая', async () => {
    const r = await readReporting(longStore(two()));
    expect([silentPair(r, 'MNE', 'RUS', 1996), silentPair(r, 'RUS', 'MNE', 1996), silentPair(r, 'KGZ', 'RUS', 1996)]).toEqual([true, true, false]);
  });
  test('территорий, которых в BACI нет до 2000 года, это тоже касается', () => {
    expect(['PSE', 'SMR', 'ASM', 'GUM', 'MYT'].map((i) => [within(i, 1999), within(i, 2000)])).toEqual(Array(5).fill([true, false]));
    expect([within('MYT', 2013), within('MYT', 2014), within('BLM', 2012), within('BLM', 2013)]).toEqual([false, true, true, false]);
  });
  test('о таких годах сказано, и предложено начать позже', async () => {
    const n = (await longNotes(longStore(two()), trade({ countries: ['PSE'], years: [1995, 2010], long: true }), [])).find((x) => x.title === 'За часть лет данных нет совсем');
    expect(n?.text).toContain('Палестина (по 1999 год)');
    expect(n?.swap?.[0]).toMatchObject({ years: [2000, 2010] });
  });
});

describe('товары, которых нет в другом справочнике', () => {
  const lost = (r: Recipe) => {
    try {
      checkGoods(r);
    } catch (e) {
      return e as { message: string; swap?: { years: number[]; long?: boolean }[] };
    }
  };
  test('смартфоны в длинном ряду: сайт говорит об этом и предлагает начать с 2012 года', () => {
    const e = lost(trade({ years: [2005, 2020], long: true, products: ['851712'] }));
    expect(e?.message).toContain('в справочнике 1992 года нет');
    expect(e?.swap?.[0]).toMatchObject({ years: [2012, 2020] });
    expect(lost(trade({ years: [2012, 2020], products: ['851712'] }))).toBeUndefined();
  });
  test('старый код в обычном ряду: предлагаем длинный', () => {
    expect(lost(trade({ years: [2012, 2020], products: ['8520'] }))?.swap?.[0]).toMatchObject({ years: [2012, 2020], long: true });
    expect(lost(trade({ years: [2012, 2020], long: true, products: ['8520'] }))).toBeUndefined();
  });
});

test('кто следит за товарами, предупреждён о кодах, которые опустели', async () => {
  const s = two();
  const got = longStore({
    ...s,
    json: async <T,>(p: string) => (p === 'baci/long/meta.json' ? { version: 'mini', years: [1995, 2024], baseYear: 1995 } : await s.json(p)) as T,
    // 950210 торговали до 2006 года, 610910 всегда, 010110 мелкий
    parquet: async (p: string) => (p === 'baci/long/w/products.parquet' ? { k: Int32Array.of(950210, 610910, 610910, 10110), t: Uint8Array.of(11, 11, 29, 11), v: Float32Array.of(9e5, 9e5, 9e5, 10) } : s.parquet(p)),
  });
  const say = async (id: string, p: Partial<Params>) => (await longNotes(got, { v: 1, view: {}, mode: 'indicator', id, p: { ...INDICATOR.get(id)!.defaults, countries: ['KGZ'], long: true, ...p } }, [])).find((n) => n.title === 'Часть кодов вышла из употребления')?.text;
  expect(plain((await say('survival', { years: [2000, 2024] }))!)).toMatch(/^К 2024 году опустел 1 код из шести знаков/);
  expect(await say('newgoods', { years: [2000, 2024], by: 'partner' })).toBeUndefined();
  expect(await say('trade', { years: [2000, 2024] })).toBeUndefined();
});

test('индекс ЮНКТАД по товарам берёт число позиций из справочника своего ряда', () => {
  const sheet = (long: boolean) => JSON.stringify(INDICATOR.get('hhi')!.sheet!({ ...INDICATOR.get('hhi')!.defaults, by: 'product', variant: 'unctad', ...(long ? { long } : {}) }));
  expect(sheet(false)).toContain('1/1224');
  expect(sheet(true)).toContain('1/1241');
});

describe('замена одним нажатием', () => {
  test('самый длинный отрезок без плохих лет', () => {
    expect(better([1995, 2024], [1995, 1996, 1997])).toEqual([{ label: 'Начать с 1998 года', years: [1998, 2024] }]);
    expect(better([1995, 2024], [2022, 2023, 2024])).toEqual([{ label: 'Закончить 2021 годом', years: [1995, 2021] }]);
    expect(better([1995, 2024], [1995, 2022, 2023, 2024])).toEqual([{ label: 'Взять 1996–2021 годы', years: [1996, 2021] }]);
  });
  test('если хороших лет мало или менять нечего, ничего не предлагаем', () => {
    expect(better([2012, 2024], [])).toEqual([]);
    expect(better([2020, 2024], [2020, 2021, 2022])).toEqual([]);
    expect(better([1995, 2024], Array.from({ length: 25 }, (_, i) => 1995 + i))).toEqual([]);
  });
  test('у стран разные пробелы: если общих лет не осталось, страна с самым большим пробелом не мешает остальным', () => {
    const long = Array.from({ length: 22 }, (_, i) => 1995 + i);
    expect(betterFor([1995, 2024], [[1995], long, [1995, 1996, 1997, 2022, 2023, 2024]])).toEqual([{ label: 'Взять 1998–2021 годы', years: [1998, 2021] }]);
    expect(betterFor([1995, 2024], [[1995], [1996]])).toEqual(better([1995, 2024], [1995, 1996]));
  });
  test('замена меняет только годы и ряд, исходный расчёт остаётся как был', () => {
    const r = trade({ years: [1995, 2024], long: true, base: 1995 });
    const next = applySwap(r, { label: '', years: [2012, 2024] });
    expect(next.mode === 'indicator' && next.p).toMatchObject({ years: [2012, 2024], base: 2012, countries: ['KGZ'] });
    expect(next.mode === 'indicator' && next.p.long).toBeUndefined();
    expect(r.mode === 'indicator' && r.p.years).toEqual([1995, 2024]);
    const same = applySwap(trade({ years: [2012, 2014] }), { label: '', years: [2012, 2014], long: true });
    expect(same.mode === 'indicator' && same.p.long).toBe(true);
  });
  test('у отчётов в старых кодах предложен длинный ряд за те же годы', async () => {
    const { outcome } = await runRecipe(two(), trade({ years: [2012, 2014] }));
    const swap = outcome.notes.flatMap((n) => n.swap ?? []);
    expect(swap).toContainEqual({ label: 'Взять длинный ряд', years: [2012, 2014], long: true });
  });
});

describe('предупреждения длинного ряда', () => {
  test('неполные годы названы, замена есть, только если остаётся достаточно лет', async () => {
    const notes = await longNotes(longStore(two()), trade({ years: [1995, 2005], long: true }), []);
    expect(plain(notes[0].text)).toContain('Кыргызстан, 1995 год: 40 % экспорта');
    expect(notes[0].swap).toEqual([{ label: 'Начать с 1997 года', years: [1997, 2005] }]);
    expect(notes.at(-1)!.title).toBe('Расчёт идёт по длинному ряду');
    // Экспорт неполный, об импорте говорить нечего
    expect((await longNotes(longStore(two()), trade({ years: [1995, 2005], long: true, flow: 'm' }), [])).map((n) => n.level)).toEqual(['info']);
  });
});

test('Таможенный союз трёх стран с 2010 года, ЕАЭС с 2015', () => {
  const who = (y: number) => ['RUS', 'BLR', 'KAZ', 'ARM', 'KGZ'].filter((i) => inClub('eaeu', i, y)).length;
  expect([1996, 2009, 2010, 2014, 2015].map(who)).toEqual([0, 0, 3, 3, 5]);
});

test('месячная модель с 2012 года не берёт для разностей курс за 2011 год, хотя он теперь есть', async () => {
  const from = async (year: number) => {
    const spec = { data: 'series', sample: { years: [year, 2014] } } as never;
    return (await loadMonths(diskStore(), spec, new Set(['fx.USD']), 3)).label(0);
  };
  expect([await from(2012), await from(2010)].map((x) => x.replace(/\D+/g, ''))).toEqual(['2012', '2009']);
});

/** Настоящие данные. Опорные числа посчитаны отдельно: прямым запросом к исходному архиву BACI_HS92_V202601. */
describe.skipIf(!existsSync('.baci/long'))('настоящий длинный ряд', () => {
  const disk = diskStore();
  test('два ряда за одни годы близки по миру, но не одинаковы', async () => {
    const sum = async (path: string, base: number) => {
      const f = await disk.parquet(`${path}/w/products.parquet`);
      let s = 0;
      for (let i = 0; i < f.v.length; i++) if (f.t[i] === 2015 - base) s += f.v[i];
      return s;
    };
    const ratio = (await sum('baci/long', 1995)) / (await sum('baci', 2012));
    expect(ratio).toBeGreaterThan(0.98);
    expect(ratio).toBeLessThan(1.02);
  });
  test('код, который заменили новым, назван, и предложено закончить раньше', async () => {
    const notes = await longNotes(longStore(disk), trade({ countries: ['CHN'], years: [1995, 2024], long: true, products: ['9502', '8703'] }), []);
    const note = notes.find((n) => n.title === 'Код товара почти перестали использовать');
    expect(plain(note!.text)).toContain('9502 (с 2007 года)');
    expect(note!.text).not.toContain('8703');
    expect(note!.swap).toEqual([{ label: 'Закончить 2006 годом', years: [1995, 2006] }]);
  });
  test('пары молчащих стран в 1995 году это пропуск: в BACI таких записей нет', async () => {
    const r = await readReporting(longStore(disk));
    for (const y of [1995, 2003, 2011]) {
      const said = new Set(r.years[y]);
      const m = await disk.parquet(`baci/long/w/matrix/${y}.parquet`);
      let bad = 0;
      for (let k = 0; k < m.i.length; k++) if (!said.has(m.i[k]) && !said.has(m.j[k])) bad++;
      expect(m.i.length).toBeGreaterThan(10_000);
      expect(bad, String(y)).toBe(0);
    }
    const g = await loadGrid(longStore(disk), { reporter: 'UZB', flow: 'x', by: 'partner', partners: ['TJK', 'RUS'], years: [1996, 1998] });
    const row = (id: string) => [...g.y.subarray(g.items.findIndex((i) => i.id === id) * 3)].slice(0, 3);
    expect(row('TJK').every(Number.isNaN)).toBe(true);
    expect(row('RUS').every((v) => v > 0)).toBe(true);
  });
});
