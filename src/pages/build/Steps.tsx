import type { ReactNode } from 'react';
import type { Recipe, View } from '@/engine/recipe';
import type { Outcome } from '@/engine/outcome';
import { Icon } from '@/ui/icons';
import { List } from '@/ui/pick/List';
import { NumberPick } from '@/ui/pick/Number';
import { Setting } from '@/ui/Setting';
import { kindOf, picked, topOf } from '@/ui/view';
import { Rows } from './Rows';
import { wishOf } from './wish';

/** Шаг конструктора: название и настройки. Что получилось после каждого шага, собрано в Trail. */
export function Step({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <section className="step" aria-label={`Шаг: ${name}`}>
      <h2 className="step-name">{name}</h2>
      {children && <div className="sets">{children}</div>}
    </section>
  );
}

/** Редкие настройки: свёрнуты, но в подписи видно, что внутри и что выбрано. */
export function More({ about, children }: { about: string; children: ReactNode }) {
  return (
    <details className="more">
      <summary>
        <span>
          <b>Ещё настройки</b>
          <small>{about}</small>
        </span>
        <Icon name="down" size={18} className="turn" />
      </summary>
      <div className="sets">{children}</div>
    </details>
  );
}

/** Что стало с данными на каждом шаге: сколько записей сложили, что не вошло, что вышло. */
export function Trail({ out }: { out: Outcome | null }) {
  const s = out?.steps;
  const rows = s ? ([['Данные', s.data], ['Отбор', s.filter], ['Расчёт', s.calc], ['График', s.view]] as const).filter(([, i]) => i?.text) : [];
  if (!rows.length) return null;
  return (
    <details className="trail">
      <summary>
        Что вошло в расчёт
        <Icon name="down" size={18} className="turn" />
      </summary>
      <dl>
        {rows.map(([name, i]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{i.text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

interface ChartProps {
  recipe: Recipe;
  out: Outcome | null;
  onView(v: Partial<View>, tag?: string): void;
}

/** Последний шаг формулы и модели. */
export function ChartStep({ children, ...p }: ChartProps & { children?: ReactNode }) {
  return (
    <Step name="График">
      <ChartRows {...p} />
      {children}
    </Step>
  );
}

/** Какие строки видны на графике и в какой шкале. Вид графика выбирают над самим графиком. */
export function ChartRows({ recipe, out, onView }: ChartProps) {
  const { view } = recipe;
  if (!out) return null;
  const kind = kindOf(out, view, wishOf(recipe));
  const many = out.table && out.table.rows.length > 1;
  const cut = many || (kind === 'bar' && out.columns && out.columns.rows.length > 3);
  const total = out.table?.rows.length ?? out.columns?.rows.length ?? 0;
  const mine = out.table ? picked(out.table, view).length : 0;
  const top = Math.min(total, mine || topOf(view, kind));
  const canLog = (kind === 'line' && out.table && (view.log || out.table.y.every((v) => !(v <= 0)))) || kind === 'scatter';
  return (
    <>
      {cut && (
        <Setting label="На графике" value={mine ? `Выбрано вручную: ${mine}` : top >= total ? `Все строки: ${total}` : `Крупнейшие ${top} из ${total}`} width={400}>
          {() => (out.table ? <Rows out={out} view={view} kind={kind} onView={onView} /> : <NumberPick label="Сколько строк" value={Math.min(total, topOf(view, 'bar'))} min={3} max={Math.min(40, total)} onChange={(v) => onView({ top: v }, 'top')} />)}
        </Setting>
      )}
      {canLog && (
        <Setting label="Шкала" value={!view.log ? 'Обычная' : kind === 'line' && out.table?.y.some((v) => v <= 0) ? (out.table.y.some((v) => v > 0) ? 'Логарифмическая, числа не больше нуля не показаны' : 'Обычная: положительных чисел нет') : 'Логарифмическая'}>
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
    </>
  );
}
