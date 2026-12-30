import { describe, expect, test } from 'vitest';
import { diskStore } from '../scripts/node-store';
import { runModel } from '@/engine/model';
import { named } from '@/engine/model/design';
import { oldCode, termCode } from '@/engine/model/terms';
import type { ModelSpec, Term } from '@/engine/recipe';
import cases from './fixtures/audit3-code.json';

/**
 * Код моделей на Python и R, третий аудит. Здесь проверяется, что нужные шаги в коде есть. Сам код на этих же настройках
 * запускает pipeline/crosscheck/run_code.py и run_code.R (случаи tc-...) и сверяет с ответом сайта.
 */
const specs = cases as unknown as Record<string, ModelSpec[]>;
const run = async (id: string, k = 0) => (await runModel(diskStore(), specs[id][k])).model!;
const code = async (id: string, k = 0) => {
  const m = await run(id, k);
  return { m, py: m.code!.py, r: m.code!.r, one: m.cols[0].coefs };
};
const close = (got: number, want: number, tol = 1e-6) => expect(Math.abs(got / want - 1), `${got} вместо ${want}`).toBeLessThan(tol);

describe('код повторяет сайт', () => {
  test('TC-399: вложенность эффектов определяют строки, а не названия', async () => {
    const { py, r, one } = await code('TC-399');
    close(one[0].se, 0.1093387153);
    expect(py).toMatch(/groupby\(e\)\[c\]\.nunique\(\) == 1\)\.all\(\)/);
    expect(r).toMatch(/within\(e, c\)/);
  });
  test('TC-401: столбцы эффектов переведены в строковый тип, иначе pyfixest их не берёт', async () => {
    const { py } = await code('TC-401');
    expect(py).toContain('d = d.astype({"country": "string"})');
  });
  test('TC-409, TC-492: строки, которые одни в группе, убраны до ошибок Дрисколла-Края', async () => {
    for (const id of ['TC-409', 'TC-492']) {
      const { py } = await code(id);
      expect(py.indexOf('transform("size") == 1'), id).toBeGreaterThan(0);
      expect(py.indexOf('transform("size") == 1'), id).toBeLessThan(py.indexOf('PanelOLS(s'));
    }
  });
  test('TC-427: годы для инструментов не зависят от соседнего столбца', async () => {
    const { py } = await code('TC-427');
    expect(py.slice(py.indexOf('# (1)'), py.indexOf('regression.abond'))).toContain('.dropna(subset=["open"])');
    const alone = (await runModel(diskStore(), { ...specs['TC-427'][0], cols: [specs['TC-427'][0].cols[0]] })).model!.cols[0];
    const both = (await run('TC-427')).cols[0];
    expect(alone.coefs.map((c) => [c.beta, c.se])).toEqual(both.coefs.map((c) => [c.beta, c.se]));
  });
  test('TC-496: неопределённая ошибка HC3 остаётся пустой', async () => {
    for (const k of [0, 1]) {
      const { py, r, one } = await code('TC-496', k);
      expect(one.find((c) => c.name === 'event')!.p).not.toBeGreaterThanOrEqual(0);
      expect(py).toContain('t.loc[t.index.isin(["event"]), ["se", "p"]] = float("nan")');
      expect(r).toMatch(/none = c\("event"\)/);
    }
  });
  test('TC-501: группы из одних нулей убраны и в R', async () => {
    const { r, m } = await code('TC-501');
    expect(m.cols[0].n).toBe(30);
    expect(r).toMatch(/ave\(s\$internet, s\$country, FUN = sum\) == 0/);
  });
  test('TC-504: число параметров при несвязных группах берётся с сайта', async () => {
    const { r, one } = await code('TC-504');
    // Эффекты стран лежат внутри групп и не считаются: остаются одна переменная и 8 лет
    close(one[0].se, 12.680756073);
    expect(r).toMatch(/cluster_vcov\(m, s\[c\("country"\)\], k = 9\)/);
  });
  test('TC-505: величины разного масштаба приведены к близкому и возвращены обратно', async () => {
    const { py } = await code('TC-505');
    expect(py).toMatch(/size = pd\.Series\(\{.*: 1e\d+/);
    expect(py).toMatch(/\.div\(size, axis=0\)/);
    // Обычной модели это не нужно
    expect((await code('TC-496')).py).not.toContain('size = pd.Series');
  });
  test('TC-509: в код попадают только те инструменты, которые остались на сайте', async () => {
    const { py, m } = await code('TC-509');
    close(m.cols[0].coefs.find((c) => c.name === 'brent')!.beta, 0.0264332460363);
    const line = py.split('\n').find((l) => l.startsWith('m = IV2SLS('))!;
    expect(line).toMatch(/s\[\["exports", "imports"\]\]\)/);
    expect(line).not.toContain('balance');
  });
});

describe('TC-499: длинные имена', () => {
  const list = specs['TC-499'][0].cols.flatMap((c) => c.x).filter((t) => t.by);
  test('у разных произведений разные имена не длиннее 32 знаков', async () => {
    for (const s of specs['TC-499']) {
      const all = [...new Map(s.cols.flatMap((c) => c.x).map((t) => [JSON.stringify(t), t])).values()];
      const names = all.map((t) => termCode('panel', t));
      expect(new Set(names).size).toBe(all.length);
      expect(names.every((x) => x.length <= 32 && /^[a-z]\w*$/.test(x))).toBe(true);
    }
  });
  test('старая ссылка с прежним сокращением находит ту же переменную', () => {
    const t: Term = list[0];
    const one = [{ name: termCode('panel', t), t }];
    expect(oldCode('panel', t)).not.toBe(one[0].name);
    expect(named(one, [oldCode('panel', t)], 'panel')).toEqual(one);
    expect(named(one, ['что-то другое'], 'panel')).toEqual([]);
  });
});
