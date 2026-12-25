import { useEffect, useMemo, useRef, useState } from 'react';
import { RATE } from '@/engine/catalog/mirror';
import type { Control, Indicator } from '@/engine/catalog/types';
import { SERIES_BY_ID } from '@/engine/data/series';
import { capital } from '@/engine/format';
import { withYears } from '@/engine/long';
import type { Outcome } from '@/engine/outcome';
import { show } from '@/engine/unit';
import type { Params, Recipe, View } from '@/engine/recipe';
import { applySwap, type Swap } from '@/engine/swap';
import { PRESET } from '@/presets';
import { EXAMPLES } from '@/presets/formulas';
import type { Point } from '@/ui/charts/common';
import { useBaciYears, useReporting } from '@/ui/data';
import { indicator, runKey, useOutcome } from '@/ui/engine';
import { useMedia } from '@/ui/hooks';
import { Icon } from '@/ui/icons';
import { Segmented } from '@/ui/Segmented';
import { mirrorYears, reporters } from '@/ui/view';
import { Actions } from './build/Actions';
import { ofIndicator } from './build/address';
import { Chooser } from './build/Chooser';
import { ControlRow, controlName } from './build/Controls';
import { FormulaSteps } from './build/FormulaSteps';
import { useRecipe } from './build/history';
import { ModelSteps } from './build/ModelSteps';
import { firstPoint, Result } from './build/Result';
import { ChartRows, More, Trail } from './build/Steps';

const MODES = [
  { id: 'indicator', label: 'Показатель' },
  { id: 'formula', label: 'Своя формула' },
  { id: 'model', label: 'Модель' },
] as const;
type Mode = Recipe['mode'];

/** Ниже этой ширины настройка и результат не помещаются рядом и живут на двух вкладках. */
const STACKED = '(max-width: 1019px)';

/** За какие годы есть данные у показателя: BACI обновляется раз в год, месячные ряды чаще. */
function yearsOf(ind: Indicator, p: Params, baci: [number, number]): [number, number] {
  const last = ind.defaults.years[1];
  if (ind.id === 'sides' || ind.id === 'mirror-gap') return [2012, last];
  if (ind.sources.includes('baci')) return baci;
  if (ind.id === 'ru-trade-month') return [SERIES_BY_ID.get('cbr.x')!.since, last];
  if (ind.id === 'rates') return [SERIES_BY_ID.get((RATE[p.variant ?? 'usd'] ?? RATE.usd)[0])!.since, last];
  return ind.defaults.years;
}

export function Build({ rest }: { rest: string }) {
  const { recipe, change, undo, redo, canUndo, canRedo, broken } = useRecipe(rest);
  // Формулу набирают по буквам: считаем, когда рука остановилась
  const live = useOutcome(recipe, recipe.mode === 'formula' ? 220 : 0);
  const [at, setAt] = useState<Point | null>(null);
  const stacked = useMedia(STACKED);
  const [tab, setTab] = useState<'setup' | 'result'>(rest ? 'result' : 'setup');
  const kept = useRef<Partial<Record<Mode, Recipe>>>({});
  kept.current[recipe.mode] = recipe;
  /** Каким был показатель, когда из него ушли в формулу: если он не менялся, вернём прежнюю формулу */
  const left = useRef('');

  const onView = (v: Partial<View>, tag?: string) => change((r) => ({ ...r, view: { ...r.view, ...v } }), tag);
  /** Замена, которую сайт предложил рядом с предупреждением: помним, что показывал расчёт до неё */
  const [swap, setSwap] = useState<{ key: string; label: string; before?: string } | null>(null);
  const onSwap = (s: Swap) => {
    const next = applySwap(recipe, s);
    setSwap({ key: runKey(next), label: s.label, before: live.error ? undefined : live.out?.say[0] });
    change(next);
  };
  const setMode = (mode: Mode) => {
    if (mode === recipe.mode) return;
    const old = kept.current[mode];
    if (mode === 'formula' && recipe.mode === 'indicator') {
      const key = runKey(recipe);
      const ind = indicator(recipe.id)!;
      const own = ind.sheet?.({ ...ind.defaults, ...recipe.p });
      const sheet = own && recipe.p.long ? { ...own, long: true } : own;
      const same = old && left.current === key;
      left.current = key;
      if (!same && sheet) return change({ v: 1, mode, sheet, view: recipe.view });
    }
    if (old) return change(old);
    if (mode === 'formula') change(EXAMPLES[0].recipe);
    else if (mode === 'model') change(PRESET.get('gravity')!.recipe);
    else change(ofIndicator('share')!);
  };

  useEffect(() => {
    document.title = live.out ? `${live.out.title} | Конструктор внешней торговли` : 'Конструктор внешней торговли';
  }, [live.out]);

  // Ctrl+Z и Ctrl+Shift+Z, но не внутри полей ввода: там своя отмена
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.code !== 'KeyZ' || (e.target as HTMLElement).closest('input,textarea')) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [undo, redo]);

  const preset = recipe.preset ? PRESET.get(recipe.preset) : undefined;
  const number = headline(live.error ? null : live.out, recipe, at);
  return (
    <main className="wrap build" data-tab={stacked ? tab : undefined}>
      <div className="bar">
        <Segmented<Mode> label="Что собираем" value={recipe.mode} options={[...MODES]} onChange={setMode} />
        <Actions recipe={recipe} live={live} undo={undo} redo={redo} canUndo={canUndo} canRedo={canRedo} />
      </div>
      {broken && (
        <p className="broken" role="status">
          <Icon name="warn" />
          Такой ссылки нет или она обрезана. Открыт расчёт по умолчанию.
        </p>
      )}
      <div className="panes">
        <div className="setup" inert={stacked && tab !== 'setup'}>
          {preset && (
            <div className="from">
              <p>{preset.question}</p>
            </div>
          )}
          {recipe.mode === 'indicator' && <IndicatorSteps recipe={recipe} change={change} live={live} onView={onView} />}
          {recipe.mode === 'formula' && <FormulaSteps recipe={recipe} change={change} live={live} onView={onView} />}
          {recipe.mode === 'model' && <ModelSteps recipe={recipe} change={change} live={live} onView={onView} />}
        </div>
        <div className="out" inert={stacked && tab !== 'result'}>
          <Result recipe={recipe} live={live} at={at} onAt={setAt} onView={onView} onBack={canUndo ? undo : undefined} onSwap={onSwap} swapped={swap?.key === runKey(recipe) ? swap : undefined} />
        </div>
      </div>
      {stacked && (
        <div className="tabs">
          <Segmented
            fill
            label="Что показать"
            value={tab}
            onChange={(t) => {
              setTab(t);
              scrollTo(0, 0);
            }}
            options={[
              { id: 'setup', label: 'Настройка' },
              {
                id: 'result',
                name: 'Результат',
                label: (
                  <>
                    Результат
                    {number && tab === 'setup' && <span className="tabs-now">{number}</span>}
                  </>
                ),
              },
            ]}
          />
        </div>
      )}
    </main>
  );
}

/** Что, где, с кем и когда: это меняют почти всегда. Остальное лежит в «Ещё настройки». */
const MAIN = new Set<Control['k']>(['countries', 'partner', 'dest', 'region', 'flow', 'products', 'years']);

type IndicatorRecipe = Extract<Recipe, { mode: 'indicator' }>;

function IndicatorSteps({ recipe, change, live, onView }: { recipe: IndicatorRecipe; change: ReturnType<typeof useRecipe>['change']; live: ReturnType<typeof useOutcome>; onView(v: Partial<View>, tag?: string): void }) {
  const ind = indicator(recipe.id)!;
  const p: Params = { ...ind.defaults, ...recipe.p };
  const baci = useBaciYears();
  const reporting = useReporting(p.long);
  const range = yearsOf(ind, p, baci);
  const [from, to] = range;
  const mirror = useMemo(() => (ind.sources.includes('baci') ? mirrorYears(reporters(recipe), reporting, from, to).map((m) => m.year) : []), [ind, recipe, reporting, from, to]);
  const set = (patch: Partial<Params>, tag?: string) =>
    change((r) => (r.mode === 'indicator' ? { ...r, title: undefined, p: patch.years ? withYears({ ...ind.defaults, ...r.p, ...patch }, patch.years) : { ...ind.defaults, ...r.p, ...patch }, view: 'countries' in patch || 'by' in patch ? { ...r.view, rows: undefined } : r.view } : r), tag);
  const pick = (id: string) => {
    const next = ofIndicator(id);
    if (!next || next.mode !== 'indicator') return;
    // Страны, годы и товары переносим на новый показатель, если он их принимает
    const to = indicator(id)!;
    const c = to.controls.find((x) => x.k === 'countries');
    const same = to.sources.includes('baci') === ind.sources.includes('baci');
    const countries = c && c.k === 'countries' && p.countries.length > 0 && p.countries.length <= c.max && (c.unions || !p.countries.some((x) => x.startsWith('u:'))) && c.max > 1 === ind.controls.some((x) => x.k === 'countries' && x.max > 1) ? p.countries : next.p.countries;
    const products = to.controls.some((x) => x.k === 'products') && p.products?.length ? { products: p.products } : {};
    change({ ...next, p: same ? { ...next.p, countries, ...products } : next.p });
  };
  const row = (c: Control) => <ControlRow key={c.k} c={c} ind={ind} p={p} set={set} range={range} mirror={mirror} />;
  const main = ind.controls.filter((c) => MAIN.has(c.k));
  const rare = ind.controls.filter((c) => !MAIN.has(c.k));
  const out = live.error ? null : live.out;
  return (
    <>
      <Chooser now={ind} onPick={pick} />
      <div className="sets">{main.map(row)}</div>
      <More about={[...rare.map((c) => controlName(c).toLowerCase()), 'шкала и строки графика'].join(', ')}>
        {rare.map(row)}
        <ChartRows recipe={recipe} out={out} onView={onView} />
      </More>
      <Trail out={out} />
      <p className="setup-more">
        {capital(ind.when)} <a href={`#/m/${ind.id}`}>Подробнее о методе</a>
      </p>
    </>
  );
}

/** Одно число для вкладки «Результат», чтобы видеть его, меняя настройки. */
function headline(out: Outcome | null, recipe: Recipe, at: Point | null): string {
  const t = out?.table;
  if (!t) return '';
  const cell = (p: Point | null) => (p ? t.y[t.rows.findIndex((r) => r.id === p.row) * t.axis.labels.length + t.axis.labels.indexOf(p.period)] : NaN);
  const known = at && t.axis.labels.includes(at.period) && t.rows.some((r) => r.id === at.row) ? at : firstPoint(out, recipe);
  const v = cell(known);
  return Number.isFinite(v) ? show(v, t.unit) : '';
}
