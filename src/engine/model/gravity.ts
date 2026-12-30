import type { ColumnsResult, ModelResult } from '../outcome';
import type { ModelSpec } from '../recipe';
import { and, money, NBSP } from '../format';
import { BY_ISO, countryLabel, expandCountries, FOCUS } from '../refs';
import { USD } from '../unit';
import type { Fitted } from './estimate';
import type { Frame } from './frame';
import { variable } from './vars';

/** Факт против модели: точки для графика и пары, где расхождение больше всего. */

const POINTS = 3000;
const ROWS = 60;

const relative = (m: Fitted) => m.col.method === 'ppml' || !!m.col.y.ln;
/** Предсказание в исходных единицах: из логарифма возвращаемся экспонентой */
const level = (m: Fitted, v: number) => (m.col.method !== 'ppml' && m.col.y.ln ? Math.exp(v) : v);

export function scatter(f: Frame, m: Fitted): ModelResult['fit'] {
  const log = relative(m) && !m.col.y.d;
  const { out, d } = m;
  const good: number[] = [];
  for (let q = 0; q < out.used.length; q++) {
    const y = d.y[out.used[q]];
    if (!log || m.col.y.ln || y > 0) good.push(q);
  }
  const step = Math.max(1, good.length / POINTS);
  const at = Array.from({ length: Math.min(good.length, POINTS) }, (_, k) => good[Math.floor(k * step)]);
  const y = variable(f.kind, m.col.y.v);
  // торговля хранится в тысячах, на оси удобнее миллионы
  const big = log && y.unit === 'тыс. $' ? 1000 : 1;
  const unit = y.unit ? `, ${big > 1 ? 'млн $' : y.unit}` : '';
  return {
    x: at.map((q) => (log ? level(m, out.fitted[q]) / big : out.fitted[q])),
    y: at.map((q) => (log ? level(m, d.y[out.used[q]]) / big : d.y[out.used[q]])),
    label: at.map((q) => f.label(d.rows[out.used[q]])),
    xLabel: `Модель: ${log ? y.label + unit : d.yLabel}`,
    yLabel: `Факт: ${log ? y.label + unit : d.yLabel}`,
    log,
    ...(good.length < out.used.length ? { hidden: out.used.length - good.length } : {}),
  };
}

/**
 * Торговля против модели за последний год выборки. С эффектами пар модель почти повторяет факт,
 * поэтому такая таблица ничего не говорит и не строится.
 */
export function potential(f: Frame, spec: ModelSpec, m: Fitted): ColumnsResult | undefined {
  if (f.kind !== 'pairs' || m.col.y.v !== 'v' || m.col.y.d || !relative(m) || m.fe.includes('ij')) return undefined;
  const focus = new Set(expandCountries(spec.focus?.length ? spec.focus : FOCUS));
  const last = f.span[1];
  const iso = [f.keys[0].at, f.keys[1].at] as ((r: number) => string)[];
  const { out, d } = m;
  const list: { r: number; fact: number; model: number }[] = [];
  for (let q = 0; q < out.used.length; q++) {
    const r = d.rows[out.used[q]];
    if (f.time[r] !== last || !(focus.has(iso[0](r)) || focus.has(iso[1](r)))) continue;
    list.push({ r, fact: level(m, d.y[out.used[q]]), model: level(m, out.fitted[q]) });
  }
  if (!list.length) return undefined;
  list.sort((a, b) => Math.abs(b.fact - b.model) - Math.abs(a.fact - a.model));
  const top = list.slice(0, ROWS).sort((a, b) => a.fact - a.model - (b.fact - b.model));
  return {
    rows: top.map((x) => ({ id: `${iso[0](x.r)}-${iso[1](x.r)}`, label: f.label(x.r).replace(/, \d{4}$/, ''), country: iso[0](x.r), item: iso[1](x.r) })),
    cols: [
      { id: 'fact', label: 'Факт', unit: USD, what: `Торговля за ${last} год` },
      { id: 'model', label: 'Модель', unit: USD, what: 'Сколько пара торговала бы, если бы вела себя как обычная пара с такими же признаками' },
      { id: 'gap', label: 'Разница', unit: USD, what: 'Факт минус модель' },
      { id: 'ratio', label: 'Факт к модели', unit: { k: 'ratio' }, what: 'Больше 1: торгуют больше обычного, меньше 1: меньше' },
    ],
    y: Float64Array.from(top.flatMap((x) => [x.fact, x.model, x.fact - x.model, x.fact / x.model])),
    scatter: { x: 'model', y: 'fact' },
    sort: 'gap',
  };
}

/** Когда спрашивают про одну страну, сразу называем пары, где до модели не хватает больше всего. */
export function shortfall(f: Frame, spec: ModelSpec, t: ColumnsResult | undefined): string[] {
  const me = spec.focus?.length === 1 ? spec.focus[0] : undefined;
  if (!t || !me || !BY_ISO.has(me)) return [];
  const low = t.rows.flatMap((r, i) => {
    const gap = t.y[i * t.cols.length + 2];
    return gap < 0 && t.y[i * t.cols.length + 3] < 0.9 ? [`${r.country === me ? `экспорту ${countryLabel(r.item!, 'to')}` : `импорту из ${countryLabel(r.country!, 'g')}`} (${money(-gap, 'usd')})`] : [];
  });
  if (!low.length) return [`${countryLabel(me)}: ни с одним крупным партнёром торговля не отстаёт от модели больше чем на 10${NBSP}%.`];
  return [`Больше всего до уровня модели в ${f.span[1]} году не хватало ${and(low.slice(0, 3))}.`];
}
