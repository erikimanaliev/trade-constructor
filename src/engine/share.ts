import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import type { Block, ModelColumn, Recipe, Sheet, Term } from './recipe';

/** Ссылка «поделиться»: рецепт в сжатом виде. Первая буква это версия формата. */
const VERSION = '1';
const toUrl = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromUrl = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const encodeRecipe = (r: Recipe): string => VERSION + toUrl(deflateSync(strToU8(JSON.stringify(r)), { level: 9 }));

export function decodeRecipe(code: string): Recipe | null {
  if (code[0] !== VERSION) return null;
  try {
    // Ссылку мог сделать кто угодно: предел размера, потом проверка каждого поля
    const raw = inflateSync(fromUrl(code.slice(1)), { out: new Uint8Array(200_000) });
    return checkRecipe(JSON.parse(strFromU8(raw)));
  } catch {
    return null;
  }
}

type Any = Record<string, unknown>;
const obj = (x: unknown): x is Any => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown): x is string => typeof x === 'string' && x.length < 2000;
/** Формулу человек пишет сам, и она бывает длинной: предел такой же, как у поля ввода */
export const EXPR_MAX = 10_000;
const expr = (x: unknown): x is string => typeof x === 'string' && x.length <= EXPR_MAX;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const strs = (x: unknown): x is string[] => Array.isArray(x) && x.length <= 300 && x.every(str);
const maybe = (x: unknown, ok: (x: unknown) => boolean) => x === undefined || ok(x);
const years = (x: unknown) => Array.isArray(x) && x.length === 2 && x.every((y) => num(y) && y >= 1980 && y <= 2100) && x[0] <= x[1];
const flag = (x: unknown) => maybe(x, (v) => v === true);
const oneOf = (...list: string[]) => (x: unknown) => list.includes(x as string);

/** Больше блоков в одной формуле не держим: столько же открывает и ссылка */
export const BLOCKS_MAX = 40;

function block(x: unknown): x is Block {
  if (!obj(x) || !str(x.id)) return false;
  if (x.kind === 'calc') return expr(x.expr) && maybe(x.name, str);
  if (x.kind === 'series') return str(x.code);
  if (x.kind === 'macro') return str(x.who) && str(x.code);
  if (x.kind === 'reported') return str(x.who) && str(x.partner) && strs(x.products) && oneOf('x', 'm')(x.flow) && oneOf('total', 'product')(x.by) && oneOf('year', 'month')(x.freq);
  return x.kind === 'trade' && str(x.who) && oneOf('x', 'm', 'turnover', 'balance')(x.flow) && [x.partners, x.exceptPartners, x.products, x.exceptProducts].every(strs) && oneOf('total', 'partner', 'product')(x.by) && [2, 4, 6].includes(x.level as number);
}

const sheet = (x: unknown): x is Sheet => obj(x) && strs(x.countries) && years(x.years) && flag(x.long) && Array.isArray(x.blocks) && x.blocks.length <= BLOCKS_MAX && x.blocks.every(block) && expr(x.expr);
const term = (x: unknown): x is Term => obj(x) && str(x.v) && maybe(x.lag, num) && maybe(x.by, term);
const column = (x: unknown): x is ModelColumn =>
  obj(x) && term(x.y) && Array.isArray(x.x) && x.x.length <= 40 && x.x.every(term) && oneOf('ols', 'ppml', 'iv', 're', 'be', 'fd', 'gmm', 'qr')(x.method) && maybe(x.tau, (v) => num(v) && v > 0 && v < 1) && maybe(x.gmm, (g) => obj(g) && maybe(g.depth, (v) => num(v) && v >= 1 && v <= 10)) && strs(x.fe) && str(x.se) && maybe(x.cluster, strs) && maybe(x.lags, num) && maybe(x.instruments, (i) => Array.isArray(i) && i.every(term)) && maybe(x.endogenous, strs);

const PARAMS: Record<string, (x: unknown) => boolean> = {
  countries: strs, years, long: flag, flow: oneOf('x', 'm', 'turnover', 'balance'), by: oneOf('total', 'partner', 'product'), level: (x) => [2, 4, 6].includes(x as number),
  partners: strs, exceptPartners: strs, products: strs, exceptProducts: strs, partner: str, region: str, dest: str, n: num, base: num, lag: num, cut: num, variant: str,
};

/** Пропускает только то, что похоже на рецепт: лишние поля отбрасываются, неверные считаются ошибкой. */
export function checkRecipe(x: unknown): Recipe | null {
  if (!obj(x) || x.v !== 1 || !maybe(x.title, str) || !maybe(x.preset, str)) return null;
  const view = obj(x.view) ? x.view : {};
  const common = {
    v: 1 as const,
    ...(x.title ? { title: x.title as string } : {}),
    ...(x.preset ? { preset: x.preset as string } : {}),
    view: Object.fromEntries(Object.entries(view).filter(([k, v]) => (k === 'chart' || k === 'at' ? str(v) : k === 'top' ? num(v) : k === 'rows' ? strs(v) : k === 'log' && typeof v === 'boolean'))),
  };
  if (x.mode === 'indicator') {
    if (!str(x.id) || !obj(x.p)) return null;
    const p: Any = {};
    for (const [k, v] of Object.entries(x.p)) {
      if (!Object.hasOwn(PARAMS, k) || v === undefined) continue;
      if (!PARAMS[k](v)) return null;
      p[k] = v;
    }
    return { ...common, mode: 'indicator', id: x.id, p } as unknown as Recipe;
  }
  if (x.mode === 'formula') return sheet(x.sheet) ? { ...common, mode: 'formula', sheet: x.sheet } : null;
  if (x.mode !== 'model' || !obj(x.model)) return null;
  const m = x.model;
  if (!oneOf('pairs', 'panel', 'series')(m.data) || !obj(m.sample) || !years(m.sample.years) || !Array.isArray(m.cols) || !m.cols.length || m.cols.length > 8 || !m.cols.every(column)) return null;
  const s = m.sample;
  if (![s.from, s.to, s.countries, s.goods, s.months].every((l) => maybe(l, strs)) || !maybe(s.minPop, num) || !flag(s.long)) return null;
  if (!maybe(m.event, (e) => obj(e) && num(e.year) && str(e.label) && maybe(e.month, num) && [e.from, e.to, e.countries].every((l) => maybe(l, strs)))) return null;
  if (!maybe(m.task, oneOf('reg', 'unitroot', 'coint', 'granger', 'var', 'ardl', 'break', 'forecast', 'synth')) || !maybe(m.focus, strs)) return null;
  if (!maybe(m.forecast, (c) => obj(c) && maybe(c.hold, num) && maybe(c.plain, (v) => typeof v === 'boolean'))) return null;
  if (!maybe(m.control, (c) => obj(c) && maybe(c.without, strs) && maybe(c.shift, (v) => typeof v === 'boolean'))) return null;
  return { ...common, mode: 'model', model: m } as unknown as Recipe;
}
