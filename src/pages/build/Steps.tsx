import type { ReactNode } from 'react';
import type { ChartKind, Recipe, View } from '@/engine/recipe';
import type { Outcome, StepInfo } from '@/engine/outcome';
import { Spark } from '@/ui/charts/Spark';
import { List } from '@/ui/pick/List';
import { NumberPick } from '@/ui/pick/Number';
import { Setting } from '@/ui/Setting';
import { KINDS, kindOf, kindsOf, topOf } from '@/ui/view';
import { Rows } from './Rows';
import { wishOf } from './wish';

/** Шаг конструктора: настройки и под ними то, что после него получилось. */
export function Step({ n, name, info, busy, children }: { n: number; name: string; info?: StepInfo; busy?: boolean; children?: ReactNode }) {
  return (
    <section className="step" aria-label={`Шаг ${n}: ${name}`}>
      <h2 className="step-name">
        <span aria-hidden="true">{n}</span>
        {name}
      </h2>
      {children && <div className="sets">{children}</div>}
      {info?.text && (
        <div className="step-out" data-busy={busy || undefined}>
          <p>{info.text}</p>
          {info.spark && info.spark.length > 2 && <Spark lines={[info.spark]} w={88} h={34} fill />}
        </div>
      )}
    </section>
  );
}

/** Последний шаг одинаков для всех режимов: вид графика и то, какие строки на нём видны. */
export function ChartStep({ recipe, out, busy, onView, n = 4, children }: { recipe: Recipe; out: Outcome | null; busy: boolean; onView(v: Partial<View>, tag?: string): void; n?: number; children?: ReactNode }) {
  const { view } = recipe;
  if (!out)
    return (
      <Step n={n} name="График">
        {children}
      </Step>
    );
  const kinds = kindsOf(out).filter((k) => k !== 'table');
  const kind = kindOf(out, view, wishOf(recipe));
  const many = out.table && out.table.rows.length > 1;
  const cut = many || (kind === 'bar' && out.columns && out.columns.rows.length > 3);
  const total = out.table?.rows.length ?? out.columns?.rows.length ?? 0;
  const top = Math.min(total, view.rows?.length ?? topOf(view, kind));
  const canLog = (kind === 'line' && out.table && out.table.y.every((v) => !(v <= 0))) || kind === 'scatter';
  return (
    <Step n={n} name="График" info={out.steps.view} busy={busy}>
      {kinds.length > 1 && (
        <Setting label="Вид" value={KINDS[kind].label}>
          {(close) => <List<ChartKind> label="Вид графика" value={kind} options={kinds.map((id) => ({ id, label: KINDS[id].label, what: KINDS[id].what, icon: KINDS[id].icon }))} onPick={(chart) => (onView({ chart }), close())} />}
        </Setting>
      )}
      {cut && (
        <Setting label="На графике" value={view.rows?.length ? `Выбрано вручную: ${view.rows.length}` : top >= total ? `Все строки: ${total}` : `Крупнейшие ${top} из ${total}`} width={400}>
          {() => (out.table ? <Rows out={out} view={view} kind={kind} onView={onView} /> : <NumberPick label="Сколько строк" value={Math.min(total, view.top ?? 15)} min={3} max={Math.min(40, total)} onChange={(v) => onView({ top: v }, 'top')} />)}
        </Setting>
      )}
      {canLog && (
        <Setting label="Шкала" value={view.log ? 'Логарифмическая' : 'Обычная'}>
          {(close) => (
            <List
              label="Шкала"
              value={view.log ? 'log' : 'lin'}
              options={[
                { id: 'lin', label: 'Обычная', what: 'Равные расстояния это равные приросты' },
                { id: 'log', label: 'Логарифмическая', what: 'Равные расстояния это одинаковый рост в процентах' },
              ]}
              onPick={(v) => (onView({ log: v === 'log' }), close())}
            />
          )}
        </Setting>
      )}
      {children}
    </Step>
  );
}
