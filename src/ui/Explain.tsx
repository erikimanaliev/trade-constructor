import { useState } from 'react';
import { fmt, period } from '@/engine/format';
import type { Recipe } from '@/engine/recipe';
import { show } from '@/engine/unit';
import type { Point } from './charts/common';
import { useExplain } from './engine';
import { Icon } from './icons';
import { Formula } from './Math';

/** «Как получилось это число»: формула с настоящими числами, шаги и слагаемые. */
export function Explain({ recipe, at, label }: { recipe: Recipe; at: Point | null; label: string }) {
  const { ex, busy, error } = useExplain(recipe, at?.row, at?.period);
  const [all, setAll] = useState(false);
  if (!at) return <p className="muted">Нажмите на точку графика или число в таблице: здесь появится расчёт с настоящими числами.</p>;
  if (error) return <p className="muted">{error.title}. {error.text}</p>;
  if (!ex) return <div className="explain-wait" aria-busy="true" />;
  const steps = ex.steps.filter((s) => Number.isFinite(s.value));
  const list = ex.parts?.list ?? [];
  const shown = all ? list : list.slice(0, 8);
  const top = Math.max(...list.map((p) => Math.abs(p.share)), 0.0001);
  return (
    <div className="explain" data-busy={busy || undefined}>
      <p className="explain-of">
        <b>{label}</b>
        {at.period && <span>{period(at.period, true)}</span>}
      </p>
      <div className="formula-scroll">
        <Formula f={ex.formula} size="l" />
      </div>
      {steps.length > 1 && (
        <dl className="steps-list">
          {steps.map((s) => (
            <div key={s.text}>
              <dt>
                <code>{s.text}</code>
              </dt>
              <dd>{show(s.value, s.unit)}</dd>
            </div>
          ))}
        </dl>
      )}
      {ex.parts && list.length > 1 && (
        <div className="parts">
          <p className="parts-head">
            Из чего сложилось <code>{ex.parts.of}</code>
            {ex.parts.when && ` за ${period(ex.parts.when, true)}`}: {fmt(list.length, 0)} строк
          </p>
          <ol>
            {shown.map((p) => (
              <li key={p.id}>
                <span className="parts-name">{p.label}</span>
                <span className="parts-bar">
                  <span style={{ width: `${(Math.abs(p.share) / top) * 100}%` }} />
                </span>
                <span className="parts-val">{show(p.value, ex.parts!.unit)}</span>
                <span className="parts-share">{fmt(p.share * 100, 1)} %</span>
              </li>
            ))}
          </ol>
          {list.length > 8 && (
            <button type="button" className="btn btn-soft" onClick={() => setAll(!all)}>
              {all ? 'Свернуть' : `Показать все ${fmt(list.length, 0)}`}
              <Icon name={all ? 'up' : 'down'} size={16} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
