import { describe, expect, it } from 'vitest';
import { balassa, complexityOf, densityOf, gainOf, outlookOf, proximity, sift, standardize } from '@/engine/calc/complexity';
import { constantShare } from '@/engine/calc/cms';
import { suppliers } from '@/engine/calc/dependence';
import { twoWay } from '@/engine/calc/iit';
import { margins, theil } from '@/engine/calc/margins';
import { mapping } from '@/engine/calc/mapping';
import { eigenCentrality, pageRank } from '@/engine/calc/network';
import { prody } from '@/engine/calc/prody';
import { kaplanMeier, spells } from '@/engine/calc/survival';

/** Все ответы ниже посчитаны на бумаге. */
const near = (a: ArrayLike<number>, b: number[], digits = 6) => {
  expect(a.length).toBe(b.length);
  b.forEach((v, i) => expect(a[i]).toBeCloseTo(v, digits));
};

describe('экономическая сложность', () => {
  // Лестница: первая страна делает всё, третья только самый простой товар
  const m = Uint8Array.from([1, 1, 1, 1, 1, 0, 1, 0, 0]);
  const c = complexityOf(m, 3, 3);
  const s = Math.sqrt(1.5);

  it('ECI это второй собственный вектор, собственные числа лестницы равны 1/4 и 1/9', () => {
    near(c.lambda, [1 / 4, 1 / 9], 9);
    near(c.eci, [s, 0, -s], 9);
  });

  it('PCI в одной шкале с ECI: сложность страны равна средней сложности её товаров', () => {
    near(c.pci, [-s, s, 3 * s], 9);
    near(c.raw, [-1, 0.5, 2].map((v) => v / Math.sqrt(3 / 8)), 9);
    near(c.eci, [(c.pci[0] + c.pci[1] + c.pci[2]) / 3, (c.pci[0] + c.pci[1]) / 2, c.pci[0]], 9);
  });

  it('разнообразие, распространённость и средняя распространённость', () => {
    near(c.diversity, [3, 2, 1]);
    near(c.ubiquity, [3, 2, 1]);
    near(c.spread, [2, 2.5, 3]);
  });

  it('близость товаров это меньшая из двух условных вероятностей', () => {
    near(proximity(m, 3, 3), [1, 2 / 3, 1 / 3, 2 / 3, 1, 1 / 2, 1 / 3, 1 / 2, 1]);
  });

  it('плотность, простор для роста и прибавка к нему', () => {
    const phi = proximity(m, 3, 3);
    const d = densityOf(m.subarray(6, 9), phi, 3);
    near(d, [1 / 2, 4 / 13, 2 / 11]);
    expect(outlookOf(m.subarray(6, 9), d, c.pci)).toBeCloseTo((4 / 13) * s + (2 / 11) * 3 * s, 9);
    const g = gainOf(m.subarray(6, 9), phi, c.pci);
    near(g, [0, (6 / 13) * s + (0.5 * 6 * 3 * s) / 11, (0.5 * 6 * s) / 13 + (6 * 3 * s) / 11], 9);
  });

  it('нормировка по генеральной совокупности', () => {
    near(standardize(Float64Array.from([1, 2, 3])), [-s, 0, s], 12);
  });

  it('RCA считается по всей торговле, пустые страны и товары уходят из расчёта', () => {
    // Страна 1 вывозит только товар 1, страна 2 оба, страна 3 слишком мала и отброшена заранее
    const x = { countries: [1, 2, 3], products: [1, 2, 3], x: Float64Array.from([30, 0, 0, 30, 30, 0, 0, 0, 10]) };
    near(balassa(x), [100 / 60, 0, 0, (0.5 * 100) / 60, (0.5 * 100) / 30, 0, 0, 0, 10]);
    const f = sift(balassa(x), 3, 3, [0, 1], [0, 1, 2]);
    expect(f.rows).toEqual([0, 1]);
    expect(f.cols).toEqual([0, 1]);
    expect([...f.m]).toEqual([1, 0, 0, 1]);
  });
});

describe('PRODY и EXPY', () => {
  it('доход товара это среднее ВВП на душу с весами из долей товара в экспорте стран', () => {
    const r = prody({ countries: [1, 2], products: [1, 2, 3], x: Float64Array.from([60, 40, 0, 20, 20, 60]) }, Float64Array.from([10000, 30000]));
    near(r.prody, [15000, 50000 / 3, 30000], 6);
    near(r.expy, [15000 * 0.6 + (50000 / 3) * 0.4, 15000 * 0.2 + (50000 / 3) * 0.2 + 18000], 6);
  });
});

describe('ширина и глубина экспорта', () => {
  const own = new Map([['a', [10, 0]], ['b', [5, 4]]]);
  const world = new Map([['a', [110, 50]], ['b', [25, 14]], ['c', [70, 40]]]);

  it('Хаммелс и Кленов: доля рынков, где страна есть, на долю внутри этих рынков', () => {
    const r = margins(own, world, 2);
    near(r.ext, [120 / 190, 10 / 100]);
    near(r.int, [15 / 120, 4 / 10]);
    near(r.share, [15 / 190, 4 / 100]);
    near(r.goods, [2, 1]);
  });

  it('товар, который вывозит только эта страна, ширину не меняет', () => {
    const r = margins(new Map([['a', [10]], ['z', [3]]]), new Map([['a', [30]], ['c', [20]], ['z', [3]]]), 1);
    near(r.ext, [20 / 40]);
    near(r.int, [13 / 20]);
    expect(r.ext[0] * r.int[0]).toBeCloseTo(13 / 40, 12);
  });

  it('Тейл: ширина это ln(n/n₁), остальное неравенство внутри вывозимых товаров', () => {
    const r = theil(new Map([['a', [8, 0]], ['b', [2, 0]]]), 4, 2);
    expect(r.ext[0]).toBeCloseTo(Math.log(2), 12);
    expect(r.int[0]).toBeCloseTo(0.8 * Math.log(1.6) + 0.2 * Math.log(0.4), 12);
    expect(r.total[0]).toBeCloseTo((3.2 * Math.log(3.2) + 0.8 * Math.log(0.8)) / 4, 12);
    expect(r.total[1]).toBeNaN();
  });
});

describe('постоянная доля рынка', () => {
  const cell = (i: string, k: string, v0: number, v1: number, w0: number, w1: number) => ({ i, k, v0, v1, w0, w1 });

  it('четыре части складываются в прирост без остатка', () => {
    const r = constantShare([cell('1', 'A', 10, 15, 100, 120), cell('1', 'B', 2, 1, 100, 110), cell('2', 'A', 5, 6, 100, 200), cell('2', 'B', 5, 8, 100, 100)]);
    expect(r.start).toBe(22);
    expect(r.end).toBe(30);
    expect(r.world).toBeCloseTo(7.15, 12);
    expect(r.goods).toBeCloseTo(-0.35, 12);
    expect(r.markets).toBeCloseTo(0.4, 12);
    expect(r.rest).toBeCloseTo(0.8, 12);
    expect(r.world + r.goods + r.markets + r.rest).toBeCloseTo(8, 12);
  });

  it('новый поток, которого раньше не было во всём мире, целиком уходит в последнюю часть', () => {
    const r = constantShare([cell('1', 'A', 10, 20, 100, 200), cell('1', 'B', 0, 7, 0, 9)]);
    expect(r.world).toBeCloseTo(10.9, 12);
    expect(r.world + r.goods + r.markets + r.rest).toBeCloseTo(17, 12);
    expect(r.rest).toBeCloseTo(7, 12);
  });
});

describe('внутриотраслевая торговля по цене', () => {
  it('Гринуэй, Хайн, Милнер: односторонняя, горизонтальная, вертикальная в обе стороны и без веса', () => {
    const r = twoWay(
      [
        { x: 100, wx: 100, qx: 10, m: 60, wm: 60, qm: 6 },
        { x: 50, wx: 50, qx: 1, m: 50, wm: 50, qm: 10 },
        { x: 20, wx: 20, qx: 20, m: 30, wm: 30, qm: 10 },
        { x: 70, wx: 70, qx: 7, m: 0, wm: 0, qm: 0 },
        { x: 10, wx: 10, qx: 0, m: 10, wm: 10, qm: 1 },
      ],
      0.15,
    );
    expect(r.total).toBe(400);
    near([r.oneWay, r.same, r.high, r.low, r.unknown], [0.3, 0.3, 0.25, 0.1, 0.05]);
  });

  it('граница коридора цен включена', () => {
    const at = (uv: number, a: number) => twoWay([{ x: uv * 100, wx: uv * 100, qx: 100, m: 100, wm: 100, qm: 100 }], a);
    expect(at(1.25, 0.25).high).toBe(0);
    expect(at(1.26, 0.25).high).toBeGreaterThan(0);
    expect(at(0.75, 0.25).low).toBe(0);
    expect(at(0.74, 0.25).low).toBeGreaterThan(0);
  });
});

describe('поставщики', () => {
  it('число, концентрация и самый крупный', () => {
    const [r] = suppliers([{ k: 300490, p: 1, v: 60 }, { k: 300490, p: 2, v: 30 }, { k: 300490, p: 3, v: 10 }, { k: 300490, p: 4, v: 0 }]);
    expect(r).toMatchObject({ k: 300490, value: 100, count: 3, top: 1, topShare: 0.6 });
    expect(r.hhi).toBeCloseTo(4600, 9);
    // При равных долях главным считаем страну с меньшим кодом, чтобы ответ не зависел от порядка строк
    expect(suppliers([{ k: 1, p: 9, v: 5 }, { k: 1, p: 4, v: 5 }])[0]).toMatchObject({ top: 4, topShare: 0.5 });
  });
});

describe('сеть торговли', () => {
  // A вывозит в B и C поровну, B в C, C в A
  const edges = { from: [0, 0, 1, 2], to: [1, 2, 2, 0], w: [1, 1, 1, 1] };

  it('PageRank с затуханием 0,85', () => {
    const a = 0.128625 / 0.3316875;
    near(pageRank(edges, 3), [a, 0.05 + 0.425 * a, 0.0925 + 0.78625 * a], 9);
  });

  it('страна без вывоза раздаёт свой вес всем поровну', () => {
    const p = pageRank({ from: [0], to: [1], w: [5] }, 2);
    // p0 = 0,075 + 0,85·p1/2, p1 = 0,075 + 0,85·(p0 + p1/2)
    const p0 = 0.5 / 1.425;
    near(p, [p0, 1 - p0], 9);
  });

  it('центральность по собственному вектору: у середины цепочки 1, у краёв 1/√2', () => {
    near(eigenCentrality({ from: [0, 1], to: [1, 2], w: [1, 1] }, 3), [Math.SQRT1_2, 1, Math.SQRT1_2], 9);
  });
});

describe('карта товаров', () => {
  it('четыре группы по знаку преимущества и сальдо', () => {
    const r = mapping([
      { id: 'a', x: 30, m: 10, w: 100 },
      { id: 'b', x: 40, m: 60, w: 100 },
      { id: 'c', x: 20, m: 5, w: 200 },
      { id: 'd', x: 10, m: 30, w: 600 },
    ]);
    // Экспорт 100, мир 1000: RCA 3, 4, 1 и 1/6
    near(r.map((p) => p.rca), [3, 4, 1, 1 / 6]);
    near(r.map((p) => p.rsca), [0.5, 0.6, 0, -5 / 7]);
    near(r.map((p) => p.tbi), [0.5, -0.2, 0.6, -0.5]);
    expect(r.map((p) => p.group)).toEqual(['A', 'B', '', 'D']);
  });
});

describe('срок жизни поставок', () => {
  it('отрезки: начатые до первого года отброшены, живые в последнем году не закончены', () => {
    const got = (y: number[]) => spells(Float64Array.from(y));
    expect(got([0, 1, 1, 0, 1])).toEqual([{ from: 1, years: 2, ended: true }, { from: 4, years: 1, ended: false }]);
    expect(got([1, 1, 0, 0, 0])).toEqual([]);
    expect(got([1, 0, 0, 5, 0])).toEqual([{ from: 3, years: 1, ended: true }]);
  });

  it('год без отчётов обрывает наблюдение, а начало сразу после него неизвестно', () => {
    expect(spells(Float64Array.from([0, 1, NaN, 1, 0]))).toEqual([{ from: 1, years: 1, ended: false }]);
  });

  it('Каплан и Мейер с ошибкой по Гринвуду', () => {
    const s = (years: number, ended: boolean) => ({ from: 1, years, ended });
    const r = kaplanMeier([s(1, true), s(1, true), s(2, true), s(3, false), s(2, false)]);
    near(r.risk, [5, 3, 1]);
    near(r.ended, [2, 1, 0]);
    near(r.alive, [0.6, 0.4, 0.4]);
    near(r.se, [Math.sqrt(0.048), Math.sqrt(0.048), Math.sqrt(0.048)]);
  });
});
