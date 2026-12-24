import { describe, expect, test } from 'vitest';
import { GONE, LAND, slings } from '@/pages/ropes';

const run = (t: number) => {
  const s = slings(1041, -116);
  s.at(t);
  return s.ropes;
};
type Rope = ReturnType<typeof run>[number];
const long = (r: Rope) => r.nodes.slice(1).reduce((a, q, i) => a + Math.hypot(q.x - r.nodes[i].x, q.y - r.nodes[i].y), 0);
const span = (r: Rope) => Math.hypot(r.nodes[17].x - r.nodes[0].x, r.nodes[17].y - r.nodes[0].y);

describe('Стропы на главной', () => {
  test('под грузом натянуты в прямую', () => run(LAND * 0.6).forEach((r) => expect(long(r) / span(r)).toBeLessThan(1.002)));
  test('после посадки провисают и почти не растягиваются', () =>
    run(LAND + 0.3).forEach((r) => {
      expect(long(r) / span(r)).toBeGreaterThan(1.01);
      expect(long(r) / (r.rest * 17)).toBeLessThan(1.03);
    }));
  test('к концу сцены уходят за верхний край', () => run(GONE).forEach((r) => r.nodes.forEach((q) => expect(q.y).toBeLessThan(-300))));
});
