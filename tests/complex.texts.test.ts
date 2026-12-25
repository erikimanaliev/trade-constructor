import { describe, expect, it } from 'vitest';
import { BASIC_INDICATORS } from '@/engine/catalog/basic';
import { CLASS_INDICATORS } from '@/engine/catalog/classes';
import { COMPLEX_INDICATORS } from '@/engine/catalog/complex';
import { LINK_INDICATORS } from '@/engine/catalog/links';
import { PAYMENT_INDICATORS } from '@/engine/catalog/payments';
import { REFS } from '@/engine/catalog/refs';
import type { Indicator } from '@/engine/catalog/types';
import { expandCountries } from '@/engine/refs';

const LIST = [...COMPLEX_INDICATORS, ...BASIC_INDICATORS, ...CLASS_INDICATORS, ...LINK_INDICATORS, ...PAYMENT_INDICATORS];

/** Всё, что показатель говорит о себе до расчёта. */
const said = (i: Indicator) => [
  i.name, i.short, i.what, i.when, ...i.limits, ...i.where.flat(), i.title(i.defaults), ...(i.bands ?? []).map((b) => b.label),
  ...i.controls.flatMap((c) => ['label' in c ? c.label : '', 'hint' in c ? (c.hint ?? '') : '', ...(c.k === 'variant' ? c.options.flatMap((o) => [o.label, o.what]) : [])]),
];

it('номера показателей не повторяются', () => {
  const ids = LIST.map((i) => i.id);
  expect(new Set(ids).size).toBe(ids.length);
});

describe.each(LIST.map((i) => [i.id, i] as const))('%s', (_, ind) => {
  it('ссылается только на работы из списка литературы', () => {
    expect(ind.refs.filter((r) => !REFS[r])).toEqual([]);
    expect(ind.refs.length).toBeGreaterThan(0);
  });

  it('говорит простыми словами и правильными знаками', () => {
    const bad = said(ind).filter((t) => /—|!|"|данн(ый|ая|ое|ые|ого) (показател|индекс|расч)|явля(ет|ют)ся|осуществля|важно отметить|в рамках|\d (%|\$|млн|млрд|тыс)/i.test(t));
    expect(bad).toEqual([]);
  });

  it('настройки по умолчанию подходят к своим полям', () => {
    const d = ind.defaults;
    for (const c of ind.controls) {
      if (c.k === 'countries') expect(expandCountries(d.countries).length).toBeLessThanOrEqual(c.max);
      if (c.k === 'level') expect(c.options).toContain(d.level);
      if (c.k === 'by') expect(c.options).toContain(d.by);
      if (c.k === 'variant') expect(c.options.map((o) => o.id)).toContain(d.variant);
      if (c.k === 'partner') expect(d.partner).toBeTruthy();
      if (c.k === 'dest') expect(d.dest).toBeTruthy();
      if (c.k === 'years') expect(d.years[1] - d.years[0] + 1).toBeGreaterThanOrEqual(c.min ?? 1);
      if (c.k === 'n' || c.k === 'base' || c.k === 'lag' || c.k === 'cut') {
        expect(d[c.k]).toBeGreaterThanOrEqual(c.min);
        expect(d[c.k]).toBeLessThanOrEqual(c.max);
      }
    }
  });
});
