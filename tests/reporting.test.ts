import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { INDICATOR } from '@/engine/catalog';
import { heard, oldCodes, silentYears } from '@/engine/data/reporting';
import { loadGrid, readReporting, silentPair } from '@/engine/data/trade';
import { loadPairs } from '@/engine/model/pairs';
import { loadPanel } from '@/engine/model/panel';
import { runRecipe } from '@/engine/run';
import { diskStore } from '../scripts/node-store';
import { CODES } from './helpers/mini';
import { trade, worldStore } from './helpers/world';

/**
 * Кыргызстан и Армения отчитались за 2012 год в старых кодах. В BACI с кодами HS2012 их отчётов нет,
 * поэтому торговля между ними за 2012 год неизвестна, хотя в списке отчитавшихся обе страны есть.
 */
const ROWS = [
  trade('KGZ', 'RUS', 870321, 2012, 10),
  trade('KGZ', 'RUS', 870321, 2013, 12),
  trade('KGZ', 'ARM', 870321, 2013, 5),
  trade('CHN', 'KGZ', 870321, 2012, 30),
  trade('CHN', 'KGZ', 870321, 2013, 33),
];
const all = Object.keys(CODES).map((i) => CODES[i]);
const told = { years: { 2012: all, 2013: all }, old: { 2012: [CODES.KGZ, CODES.ARM] } };
const store = worldStore(ROWS, { extra: { 'refs/reporting.json': told } });

describe('отчёты в кодах старше HS2012', () => {
  test('вычитаются из отчитавшихся, сам список остаётся в данных', async () => {
    const r = await readReporting(store);
    expect(r.years[2012]).not.toContain(CODES.KGZ);
    expect(r.years[2013]).toContain(CODES.KGZ);
    expect(r.old![2012]).toEqual([CODES.KGZ, CODES.ARM]);
    expect(told.years[2012]).toContain(CODES.KGZ);
    expect(heard({ years: told.years }).years).toBe(told.years);
  });
  test('пара двух таких стран это пропуск, а не ноль; если одна сторона видна, то ноль', async () => {
    const r = await readReporting(store);
    expect([silentPair(r, 'KGZ', 'ARM', 2012), silentPair(r, 'KGZ', 'ARM', 2013), silentPair(r, 'KGZ', 'KAZ', 2012)]).toEqual([true, false, false]);
    const g = await loadGrid(store, { reporter: 'KGZ', flow: 'x', by: 'partner', partners: ['ARM', 'KAZ'], years: [2012, 2013] });
    const row = (id: string) => [...g.y.subarray(g.items.findIndex((i) => i.id === id) * 2)].slice(0, 2);
    expect(row('ARM')).toEqual([NaN, 5000]);
    expect(row('KAZ')).toEqual([0, 0]);
  });
  test('предупреждение говорит о старых кодах, а не о том, что страна ничего не передала', async () => {
    const { outcome } = await runRecipe(store, { v: 1, view: {}, mode: 'indicator', id: 'trade', p: { ...INDICATOR.get('trade')!.defaults, countries: ['KGZ'], years: [2012, 2013], flow: 'x' } });
    const text = outcome.notes.map((n) => `${n.title}. ${n.text}`).join('\n').replace(/[\u00a0\u202f]/g, ' ');
    expect(text).toContain('В кодах старше 2012 года отчитались: Кыргызстан (2012).');
    expect(text).not.toContain('не передал');
  });
  test('молчавшие и отчитавшиеся в старых кодах не смешиваются', () => {
    const r = heard({ years: { 2012: [CODES.KGZ], 2013: [CODES.KGZ] }, old: { 2012: [CODES.KGZ] } });
    expect(silentYears(r, 'KGZ', [2012, 2013])).toEqual([]);
    expect(silentYears(r, 'ARM', [2012, 2013])).toEqual([2012, 2013]);
    expect(oldCodes(r, ['ARM', 'RUS'], [2012, 2013])).toEqual([]);
    expect(oldCodes(r, ['KGZ'], [2013, 2013])).toEqual([]);
  });
});

/** Настоящие данные: ни одной пары двух молчащих стран в BACI нет, значит и список старых кодов верен. */
describe.skipIf(!existsSync('.baci'))('настоящие данные', () => {
  const disk = diskStore();
  test('в BACI нет торговли между странами, которых мы считаем молчащими', async () => {
    const r = await readReporting(disk);
    for (const y of [2012, 2014, 2016, 2019]) {
      const said = new Set(r.years[y]);
      const m = await disk.parquet(`baci/w/matrix/${y}.parquet`);
      const [i, j] = [m.i ?? m.x, m.j ?? m.m] as ArrayLike<number>[];
      const bad = Array.from({ length: i.length }, (_, n) => n).filter((n) => !said.has(i[n]) && !said.has(j[n]));
      expect(i.length).toBeGreaterThan(10_000);
      expect(bad.length, String(y)).toBe(0);
    }
  });
  test('в панели стран показатели по торговле за такие годы не берутся', async () => {
    const f = await loadPanel(disk, { data: 'panel', sample: { years: [2012, 2015], countries: ['KGZ', 'KAZ'] }, cols: [{ y: { v: 'txk' }, x: [{ v: 'NY.GDP.PCAP.PP.KD' }] }] } as never, new Set(['txk', 'NY.GDP.PCAP.PP.KD']), 0);
    const known = (v: string) => Array.from({ length: f.n }, (_, r) => [`${f.keys[0].at(r)} ${f.keys[1].at(r)}`, !Number.isNaN(f.raw(v)[r])] as const).filter(([, ok]) => !ok).map(([k]) => k);
    expect(known('txk')).toEqual(['KGZ 2012', 'KGZ 2013', 'KGZ 2014']);
    expect(known('NY.GDP.PCAP.PP.KD')).toEqual([]);
    expect(f.late?.[0].text).toContain('в модель не вошли');
  });
  test('в модели такие пары исключены, а не нулевые', async () => {
    const f = await loadPairs(disk, { data: 'pairs', sample: { years: [2012, 2012] } } as never, new Set(['v']), 0);
    expect(f.label).toBeTypeOf('function');
    const has = Array.from({ length: f.n }, (_, k) => `${f.keys[0].at(k)}-${f.keys[1].at(k)}`);
    expect(has).not.toContain('KGZ-ARM');
    expect(has).toContain('KGZ-KAZ');
    expect(f.late?.[0].text).toContain('Кыргызстан');
  });
});
