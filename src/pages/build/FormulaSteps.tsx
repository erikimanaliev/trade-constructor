import { useCallback, useMemo, useRef, useState } from 'react';
import { normalizeId } from '@/engine/lang';
import type { Block, Recipe, Sheet, View } from '@/engine/recipe';
import { macroNames } from '@/engine/data/macro';
import { SERIES_BY_ID } from '@/engine/data/series';
import { settle, withYears } from '@/engine/long';
import { describeBlock } from '@/engine/say';
import { BLOCKS_MAX } from '@/engine/share';
import { planSheet, usesThis } from '@/engine/sheet';
import type { Unit } from '@/engine/unit';
import { EXAMPLES } from '@/presets/formulas';
import { useBaciYears, useFile } from '@/ui/data';
import { fault, type Fault, type Live } from '@/ui/engine';
import { Icon } from '@/ui/icons';
import { Formula } from '@/ui/Math';
import { Panel } from '@/ui/Panel';
import { Countries } from '@/ui/pick/Countries';
import { List } from '@/ui/pick/List';
import { Years } from '@/ui/pick/Years';
import { Setting } from '@/ui/Setting';
import { countriesWord, yearsWord } from '@/ui/words';
import { AddBlock, BlockCard, fresh, type MacroIndex } from './Blocks';
import { FormulaInput } from './FormulaInput';
import type { useRecipe } from './history';
import { ChartStep, Step, Trail } from './Steps';

type FormulaRecipe = Extract<Recipe, { mode: 'formula' }>;

const big = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);
const LETTERS = [...'ABCDEFGHJKLMNPQRSTUVWXYZ'];
const KNOWN = new Set(EXAMPLES.map((e) => e.recipe.title));

/** Единицы ответа: сайт выводит их из формулы сам, но человек может назвать точнее. */
const UNITS: { id: string; label: string; what: string; unit?: Unit }[] = [
  { id: 'auto', label: 'Определить по формуле', what: 'Доллары на доллары дают отношение, рост даёт проценты' },
  { id: 'share', label: 'Доля в процентах', what: '0,25 покажем как 25 %', unit: { k: 'share' } },
  { id: 'percent', label: 'Проценты', what: '25 покажем как 25 %', unit: { k: 'percent' } },
  { id: 'usd', label: 'Доллары', what: 'Торговля внутри расчётов хранится в тысячах долларов', unit: { k: 'money', cur: 'usd' } },
  { id: 'rub', label: 'Рубли', what: 'Тысячи долларов, умноженные на курс, дают тысячи рублей', unit: { k: 'money', cur: 'rub' } },
  { id: 'index', label: 'Индекс', what: 'Число без единицы, один знак после запятой', unit: { k: 'index' } },
  { id: 'num', label: 'Просто число', what: 'Без единицы, два знака после запятой', unit: { k: 'num' } },
];
const unitId = (u?: Unit) => (!u ? 'auto' : (UNITS.find((x) => x.unit && x.unit.k === u.k && x.unit.cur === u.cur && !u.label)?.id ?? 'own'));

/** Годы, за которые есть данные сразу во всех блоках. */
function rangeOf(blocks: Block[], baci: [number, number], macro?: MacroIndex | null): [number, number] {
  const now = new Date().getFullYear();
  const all = blocks.flatMap((b): [number, number][] => {
    if (b.kind === 'trade') return [baci];
    if (b.kind === 'macro') return [[macro?.[b.code]?.from ?? 1990, macro?.[b.code]?.to ?? now - 1]];
    if (b.kind === 'series') return [[SERIES_BY_ID.get(b.code)?.since ?? 2012, now]];
    if (b.kind === 'reported') return [b.freq === 'month' ? [2021, now] : [2012, now - 1]];
    return [];
  });
  if (!all.length) return baci;
  const from = Math.max(...all.map((r) => r[0]));
  const to = Math.min(...all.map((r) => r[1]));
  return from <= to ? [from, to] : [Math.min(...all.map((r) => r[0])), Math.max(...all.map((r) => r[1]))];
}

const clamp = ([a, b]: [number, number], [lo, hi]: [number, number]): [number, number] => {
  const x = Math.max(lo, Math.min(hi, a));
  return [x, Math.max(x, Math.min(hi, b))];
};

export function FormulaSteps({ recipe, change, live, onView }: { recipe: FormulaRecipe; change: ReturnType<typeof useRecipe>['change']; live: Live; onView(v: Partial<View>, tag?: string): void }) {
  const { sheet } = recipe;
  const raw = useFile<MacroIndex>('wb/index.json');
  const macro = useMemo(() => raw && macroNames(raw), [raw]);
  const baci = useBaciYears();
  const [open, setOpen] = useState<string | null>(null);
  const range = rangeOf(sheet.blocks, baci, macro);

  const set = (patch: Partial<Sheet>, tag?: string) =>
    change((r) => {
      if (r.mode !== 'formula') return r;
      const next = patch.years ? withYears({ ...r.sheet, ...patch }, patch.years) : settle({ ...r.sheet, ...patch });
      // Название примера после правок обманывало бы, своё название не трогаем
      return { ...r, title: KNOWN.has(r.title) ? undefined : r.title, sheet: next, view: patch.countries || patch.blocks ? { ...r.view, rows: undefined } : r.view };
    }, tag);
  const setBlocks = (blocks: Block[], tag?: string) => set({ blocks, years: clamp(sheet.years, rangeOf(blocks, baci, macro)) }, tag);

  const add = (kind: Block['kind']) => {
    const taken = new Set(sheet.blocks.map((b) => normalizeId(b.id)));
    const id = LETTERS.find((l) => !taken.has(l)) ?? Array.from({ length: BLOCKS_MAX + 1 }, (_, k) => `X${k + 1}`).find((x) => !taken.has(x))!;
    const data = sheet.blocks.find((b) => b.kind !== 'calc');
    setBlocks([...sheet.blocks, fresh(kind, id, data?.id)]);
    setOpen(id);
  };

  // Проверка набранной формулы без загрузки данных: буквы, скобки, названия функций, круговые ссылки
  const latest = useRef(sheet);
  latest.current = sheet;
  const check = useCallback((expr: string): Fault | null => test({ ...latest.current, expr }), []);
  const checkOf = (id: string) => (expr: string) => test({ ...latest.current, expr: id, blocks: latest.current.blocks.map((b) => (b.id === id && b.kind === 'calc' ? { ...b, expr } : b)) });

  const words = useMemo(() => sheet.blocks.map((b) => ({ id: b.id, what: big(describeBlock(b, undefined, macro ?? undefined)) })), [sheet.blocks, macro]);
  const perCountry = sheet.blocks.some((b) => b.kind !== 'calc' && usesThis(b));
  const math = !live.error && live.of?.mode === 'formula' ? live.out?.method.formulas : undefined;
  const bad = live.error;
  return (
    <>
      <Start title={KNOWN.has(recipe.title) ? recipe.title! : 'Своя формула'} onPick={(r) => change(r)} />
      <Step name="Данные">
        {sheet.blocks.map((b) => (
          <BlockCard
            key={b.id}
            b={b}
            long={sheet.long}
            macro={macro}
            open={open === b.id}
            onOpen={() => setOpen(open === b.id ? null : b.id)}
            onChange={(next, tag) => setBlocks(sheet.blocks.map((x) => (x.id === b.id ? next : x)), tag)}
            onRemove={
              sheet.blocks.length > 1
                ? () => {
                    setOpen(null);
                    setBlocks(sheet.blocks.filter((x) => x.id !== b.id));
                  }
                : undefined
            }
            check={checkOf(b.id)}
            fault={bad?.block === b.id ? bad : null}
            others={words.filter((w) => w.id !== b.id)}
          />
        ))}
        {sheet.blocks.length < BLOCKS_MAX ? <AddBlock onAdd={add} /> : <p className="muted">В одной формуле не больше {BLOCKS_MAX} блоков.</p>}
      </Step>
      <Step name="Отбор">
        {perCountry && (
          <Setting label="Для каких стран" value={big(countriesWord(sheet.countries, 'n', 'Не выбраны'))}>
            {(close) => <Countries value={sheet.countries} max={30} unions every onChange={(countries) => set({ countries })} onDone={close} />}
          </Setting>
        )}
        <Setting label="Годы" value={yearsWord(sheet.years)} width={380}>
          {() => <Years value={sheet.years} range={range} onChange={(years) => set({ years }, 'years')} />}
        </Setting>
      </Step>
      <Step name="Формула">
        <div className="fx-box">
          <FormulaInput label="Формула ответа" value={sheet.expr} onChange={(expr) => set({ expr }, 'expr')} check={check} fault={bad && !bad.block && bad.len ? bad : null} blocks={words} />
          {math && (
            <div className="fx-math formula-scroll">
              <Formula f={math[0].f} />
            </div>
          )}
        </div>
        <Setting label="Единица ответа" value={UNITS.find((u) => u.id === unitId(sheet.unit))?.label ?? sheet.unit?.label ?? ''}>
          {(close) => <List label="Единица ответа" value={unitId(sheet.unit)} options={UNITS} onPick={(id) => (set({ unit: UNITS.find((u) => u.id === id)!.unit }), close())} />}
        </Setting>
      </Step>
      <ChartStep recipe={recipe} out={live.error ? null : live.out} onView={onView}>
        <Title recipe={recipe} change={change} />
      </ChartStep>
      <Trail out={live.error ? null : live.out} />
      <p className="setup-more">
        Все функции с описаниями открываются кнопкой «Функции». Аргументы разделяются точкой с запятой, дробная часть пишется через запятую, как в русском Excel.
      </p>
    </>
  );
}

function test(sheet: Sheet): Fault | null {
  try {
    planSheet(sheet);
    return null;
  } catch (e) {
    return fault(e);
  }
}

/** Название расчёта: попадёт в заголовок, на картинку и в выгрузку. */
export function Title({ recipe, change }: { recipe: Recipe; change: ReturnType<typeof useRecipe>['change'] }) {
  return (
    <Setting label="Название" value={recipe.title ?? 'По расчёту'}>
      {(close) => (
        <form
          className="picker"
          onSubmit={(e) => {
            e.preventDefault();
            close();
          }}
        >
          <input
            data-focus
            className="field"
            type="text"
            maxLength={140}
            value={recipe.title ?? ''}
            placeholder="Например: зависимость импорта от Китая"
            aria-label="Название расчёта"
            enterKeyHint="done"
            onChange={(e) => change((r) => ({ ...r, title: e.target.value || undefined }), 'title')}
          />
          <p className="hint">Название видно на странице, на картинке и в файлах. Если оставить пустым, сайт составит его сам.</p>
        </form>
      )}
    </Setting>
  );
}

/** Начать можно с готового примера: своя формула никогда не открывается пустой. */
function Start({ title, onPick }: { title: string; onPick(r: Recipe): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="chooser">
      <button ref={ref} type="button" className="chooser-now" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <b>{title}</b>
          <small>Блоки данных обозначены буквами, из букв и функций складывается ответ. Нажмите, чтобы взять готовый пример</small>
        </span>
        <Icon name="down" />
      </button>
      <Panel open={open} onClose={() => setOpen(false)} anchor={ref} title="Примеры формул" width={460}>
        <List
          label="Примеры формул"
          options={EXAMPLES.map((e) => ({ id: e.id, label: e.name, what: e.what }))}
          onPick={(id) => {
            setOpen(false);
            onPick(EXAMPLES.find((e) => e.id === id)!.recipe);
          }}
        />
      </Panel>
    </div>
  );
}
