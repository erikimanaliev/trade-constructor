import { useMemo, useState, type ReactNode } from 'react';
import { SITE } from '@/config';
import type { Outcome, TableResult } from '@/engine/outcome';
import type { Recipe, View } from '@/engine/recipe';
import type { Swap } from '@/engine/swap';
import { seriesCodes, sourceLines } from '@/export/sources';
import { PRESET } from '@/presets';
import type { Point } from '@/ui/charts/common';
import { useBaci, usePossible, useReporting, useSources } from '@/ui/data';
import { indicator, runKey, type Fault, type Live } from '@/ui/engine';
import { Explain } from '@/ui/Explain';
import { Icon } from '@/ui/icons';
import { MethodView } from '@/ui/MethodView';
import { Notes } from '@/ui/Notes';
import { PeriodPick } from '@/ui/pick/Period';
import { ResultChart } from '@/ui/ResultChart';
import { Segmented } from '@/ui/Segmented';
import { ColumnsTable, ResultTable } from '@/ui/Table';
import { choose, kindName, KINDS, kindOf, kindsOf, marksOf } from '@/ui/view';
import { BigNumber } from './BigNumber';
import { FitChecks, FitGaps, FitTable } from './FitTable';
import { wishOf } from './wish';

interface Props {
  recipe: Recipe;
  live: Live;
  at: Point | null;
  onAt(p: Point): void;
  onView(v: Partial<View>, tag?: string): void;
  onBack?(): void;
  /** Поставить замену, которую предложил сайт */
  onSwap(s: Swap): void;
  /** Замена, которую только что поставили: что было до неё */
  swapped?: { label: string; before?: string };
  /** Что ещё можно сделать с ответом: открыть как формулу */
  more?: ReactNode;
}

/** Точка, на которой раскрыт расчёт, пока человек не выбрал свою: первая строка, последний период. */
export function firstPoint(out: Outcome, recipe: Recipe): Point | null {
  const t = out.table;
  if (!t?.rows.length) return null;
  const c = choose(t, recipe.view, kindOf(out, recipe.view, wishOf(recipe)));
  const w = t.axis.labels.length;
  for (const i of c.rows) for (let k = w - 1; k >= 0; k--) if (Number.isFinite(t.y[i * w + k])) return { row: t.rows[i].id, period: t.axis.labels[k] };
  return null;
}

const has = (t: TableResult | undefined, p: Point | null) => !!p && !!t && t.axis.labels.includes(p.period) && t.rows.some((r) => r.id === p.row);

export function Result({ recipe, live, at, onAt, onView, onBack, onSwap, swapped, more }: Props) {
  const { out, of, busy, progress, error } = live;
  const reporting = useReporting(out?.long);
  const [tab, setTab] = useState('');
  const wish = wishOf(recipe);

  const marks = useMemo(() => (out && of ? marksOf(out, of, reporting) : []), [out, of, reporting]);

  if (error && !busy) return <Trouble error={error} onBack={onBack} onSwap={onSwap} onRetry={live.retry} />;
  if (!out) return <Wait text={progress} />;

  const kinds = kindsOf(out).filter((k) => k !== 'table');
  const kind = kindOf(out, recipe.view, wish);
  const point = has(out.table, at) ? at : firstPoint(out, recipe);
  const row = out.table?.rows.find((r) => r.id === point?.row);
  const preset = recipe.preset ? PRESET.get(recipe.preset) : undefined;
  const explained = of && (of.mode === 'formula' || (of.mode === 'indicator' && !!indicator(of.id)?.sheet));
  // Оговорка пресета с моделью говорит о его столбцах: как только модель изменили, она уже о другом расчёте
  const same = !!preset && (recipe.mode === 'model' ? runKey(recipe) === runKey(preset.recipe) : recipe.mode === 'indicator' && preset.recipe.mode === 'indicator' ? recipe.id === preset.recipe.id : recipe.mode === preset.recipe.mode);
  const notes = same && preset.careful ? [{ level: 'warn' as const, title: 'Чего этот расчёт не доказывает', text: preset.careful }, ...out.notes] : out.notes;

  // Столбцы стоят за один период, и его можно выбрать
  const times = kind === 'bar' && out.table && out.table.axis.labels.length > 1 ? out.table.axis : undefined;

  const m = out.model;
  const doubts = m?.tests.filter((t) => t.ok === false).length ?? 0;
  const tabs: { id: string; label: ReactNode; view(): ReactNode }[] = [];
  if (m?.cols.some((c) => c.coefs.length > 0)) tabs.push({ id: 'fit', label: 'Таблица модели', view: () => <FitTable m={m} /> });
  if (m?.tests.length) tabs.push({ id: 'tests', label: doubts ? `Проверки, есть замечания: ${doubts}` : 'Проверки', view: () => <FitChecks m={m} /> });
  if (m?.gaps?.rows.length) tabs.push({ id: 'gaps', label: 'Факт против модели', view: () => <FitGaps m={m} /> });
  for (const x of m?.tables ?? []) tabs.push({ id: x.tab, label: x.tab, view: () => <ColumnsTable key={x.title} t={x.t} /> });
  if (explained && row) tabs.push({ id: 'how', label: 'Расчёт', view: () => <Explain recipe={of} at={point} label={row.label} /> });
  if (out.table || out.columns)
    tabs.push({
      id: 'numbers',
      label: 'Числа',
      view: () => (
        <>
          {out.table && <ResultTable key={out.title} t={out.table} at={point} onAt={explained ? onAt : undefined} />}
          {out.columns && <ColumnsTable key={out.title} t={out.columns} />}
        </>
      ),
    });
  tabs.push({
    id: 'method',
    label: 'Методика и источники',
    view: () => (
      <>
        <MethodView m={out.method} />
        <Sources out={out} recipe={of ?? recipe} />
      </>
    ),
  });
  const now = tabs.find((t) => t.id === tab) ?? tabs[0];

  return (
    <div className="result" data-busy={busy || undefined} aria-busy={busy}>
      <header className="result-head">
        <h1>{out.title}</h1>
        {out.table && !m && <BigNumber t={out.table} at={point} />}
        {out.say.length > 0 && (
          <div className="say">
            {out.say.map((s) => (
              <p key={s}>{s}</p>
            ))}
          </div>
        )}
      </header>

      {swapped && !busy && (
        <div className="swapped" role="status">
          <p>
            <b>{swapped.label}.</b> {swapped.before && <>До замены было так: {swapped.before}</>}
          </p>
          {onBack && (
            <button type="button" className="btn btn-soft btn-small" onClick={onBack}>
              Вернуть
            </button>
          )}
        </div>
      )}

      {kinds.length > 0 && kind !== 'table' && (
        <section className="result-chart" aria-label="График">
          {(kinds.length > 1 || times) && (
            <div className="kinds">
              {kinds.length > 1 && (
                <Segmented
                  size="s"
                  label="Вид графика"
                  value={kind}
                  onChange={(chart) => onView({ chart })}
                  options={kinds.map((k) => ({
                    id: k,
                    name: kindName(k, out),
                    label: (
                      <>
                        <Icon name={KINDS[k].icon} size={18} />
                        <span className="kind-name">{kindName(k, out)}</span>
                      </>
                    ),
                  }))}
                />
              )}
              {times && out.table && <PeriodPick axis={times} at={choose(out.table, recipe.view, kind).at} onChange={(i) => onView({ at: times.labels[i] })} />}
            </div>
          )}
          <ResultChart out={out} kind={kind} view={recipe.view} marks={marks} at={point} onAt={explained ? onAt : undefined} />
        </section>
      )}

      <Notes notes={notes} onSwap={onSwap} />

      <section className="deep">
        <Segmented size="s" label="Подробности расчёта" value={now.id} onChange={setTab} options={tabs.map(({ id, label }) => ({ id, label }))} />
        <div key={now.id} className="deep-in">
          {now.view()}
        </div>
      </section>
      {more}
    </div>
  );
}

/** Откуда взяты числа этого ответа, с версиями и датами. */
function Sources({ out, recipe }: { out: Outcome; recipe: Recipe }) {
  const sources = useSources();
  const baci = useBaci();
  const lines = sourceLines(out.sources, { sources: sources ?? {}, baci: baci ? { hs: 'HS2012', ...baci } : undefined }, seriesCodes(recipe), out.long);
  return (
    <section>
      <h3 className="part">Источники</h3>
      <ul className="src">
        {lines.map((s, i) => (
          <li key={s.id + i}>
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.name}
              <Icon name="out" size={14} />
            </a>
            <span>{[s.version, s.period && `период ${s.period}`].filter(Boolean).join(', ')}</span>
          </li>
        ))}
      </ul>
      <p className="hint">Числа посчитаны в вашем браузере. {SITE} ничего не отправляет на сервер.</p>
    </section>
  );
}

function Trouble({ error, onBack, onSwap, onRetry }: { error: Fault; onBack?(): void; onSwap(s: Swap): void; onRetry(): void }) {
  const swaps = usePossible()(error.swap);
  return (
    <div className="trouble" role="alert">
      <Icon name="warn" size={28} />
      <h1>{error.title}</h1>
      <p>{error.text}</p>
      <div>
        {swaps.map((s) => (
          <button key={s.label} type="button" className="btn btn-main" onClick={() => onSwap(s)}>
            {s.label}
          </button>
        ))}
        {onBack && (
          <button type="button" className={swaps.length ? 'btn btn-soft' : 'btn btn-main'} onClick={onBack}>
            Вернуть как было
          </button>
        )}
        <button type="button" className="btn btn-soft" onClick={onRetry}>
          Повторить
        </button>
      </div>
    </div>
  );
}

function Wait({ text }: { text: string }) {
  return (
    <div className="result wait" aria-busy="true">
      <div className="wait-title" />
      <div className="wait-line" />
      <div className="chart-wait" style={{ height: 340 }} />
      <p className="muted" role="status">
        {text || 'Загружаю данные'}
      </p>
    </div>
  );
}
