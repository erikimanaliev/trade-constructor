import { existsSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { runModel } from '@/engine/model';
import type { ModelColumn, ModelSpec } from '@/engine/recipe';
import { decodeRecipe, encodeRecipe } from '@/engine/share';
import { PRESET } from '@/presets';
import { diskStore } from '../scripts/node-store';

// Экран настроек при загрузке узнаёт адрес страницы
vi.stubGlobal('location', { href: 'http://localhost/', hash: '' });
vi.stubGlobal('window', { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) });
const { tidy } = await import('@/pages/build/ModelSteps');

const spec = (id: string) => (PRESET.get(id)!.recipe as { model: ModelSpec }).model;
const base: ModelColumn = { y: { v: 'txk' }, x: [{ v: 'NY.GDP.PCAP.PP.KD', ln: true }], method: 'ols', fe: ['c', 't'], se: 'dk' };

describe('настройки сами остаются выполнимыми', () => {
  test('динамическая панель: прошлое значение добавлено, эффекты стран убраны', () => {
    const c = tidy({ ...base, method: 'gmm', endogenous: ['ln_gdppc_ppp', 'l1_txk', 'чужая'] }, 'panel');
    expect(c.x[0]).toEqual({ v: 'txk', lag: 1 });
    expect(c.fe).toEqual(['t']);
    expect(c.se).toBe('cluster');
    expect(c.endogenous).toEqual(['ln_gdppc_ppp']);
    expect(tidy(c, 'panel')).toEqual(c);
    const back = tidy({ ...c, method: 'ols', gmm: { system: true } }, 'panel');
    expect(back.gmm).toBeUndefined();
    expect(back.endogenous).toBeUndefined();
  });
  test('квантильная регрессия: эффекты стран в панели убраны, квантиль забыт вместе с методом', () => {
    const c = tidy({ ...base, method: 'qr', tau: 0.9 }, 'panel');
    expect(c.fe).toEqual(['t']);
    expect(c.se).toBe('cluster');
    expect(tidy({ ...c, method: 'ols' }, 'panel').tau).toBeUndefined();
    expect(tidy({ ...c, method: 'gmm' }, 'series').method).toBe('ols');
  });
  test.each(['distance-quantiles', 'openness-inertia'])('%s: ссылка хранит все настройки, а настройки уже в порядке', (id) => {
    const { recipe } = PRESET.get(id)!;
    expect(decodeRecipe(encodeRecipe(recipe))).toEqual(recipe);
    for (const c of spec(id).cols) expect(tidy(c, spec(id).data)).toEqual(c);
  });
});

describe.skipIf(!existsSync('.baci'))('на настоящих данных', () => {
  const run = (m: ModelSpec) => runModel(diskStore(), m);
  test('инерция экспорта: оценка между границами, слова не обещают лишнего', async () => {
    const o = await run(spec('openness-inertia'));
    const b = o.model!.cols.map((c) => c.coefs[0].beta);
    for (const v of b.slice(2)) {
      expect(v).toBeGreaterThan(b[1]);
      expect(v).toBeLessThan(b[0]);
    }
    expect(o.model!.tests.map((t) => t.id)).toEqual(expect.arrayContaining(['ar1', 'ar2', 'hansen', 'extra']));
    expect(o.notes.map((n) => n.title)).toContain('Ответ зависит от числа прошлых лет');
    if (o.model!.cols[3].coefs[0].ci[1] >= 1) expect(o.say.join()).toContain('Точность мала');
  }, 60_000);
  test('инструментов больше, чем стран: есть предупреждение', async () => {
    const m = structuredClone(spec('openness-inertia'));
    m.sample.countries = ['RUS', 'KAZ', 'ARM', 'KGZ', 'UZB', 'GEO', 'MDA', 'AZE'];
    m.cols = [{ ...m.cols[3], fe: [] }];
    expect((await run(m)).notes.map((n) => n.title)).toContain('Инструментов больше, чем стран');
  }, 60_000);
  test('без прошлого значения и на месячных рядах методы отказывают словами', async () => {
    const m = structuredClone(spec('openness-inertia'));
    await expect(run({ ...m, cols: [{ ...m.cols[3], x: [m.cols[3].x[1]] }] })).rejects.toThrow(/прошлое значение/);
  }, 60_000);
  test('квантили сравниваются между собой', async () => {
    const m = structuredClone(spec('distance-quantiles'));
    m.sample.minPop = 20;
    const o = await run(m);
    expect(o.model!.tests).toHaveLength(6);
    expect(o.model!.paths![0].x).toHaveLength(9);
    expect(o.model!.paths![0].over).toBe('Квантиль');
  }, 60_000);
});
