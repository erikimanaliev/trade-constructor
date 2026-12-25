import { useDeferredValue, useMemo, useState } from 'react';
import type { Outcome } from '@/engine/outcome';
import type { ChartKind, View } from '@/engine/recipe';
import { period } from '@/engine/format';
import { scaleOf, show } from '@/engine/unit';
import { Icon } from '@/ui/icons';
import { useArrows } from '@/ui/pick/List';
import { NumberPick } from '@/ui/pick/Number';
import { Segmented } from '@/ui/Segmented';
import { choose, picked, topOf } from '@/ui/view';

const MAX = 20;

/** Какие строки показать: самые большие или выбранные вручную. */
export function Rows({ out, view, kind, onView }: { out: Outcome; view: View; kind: ChartKind; onView(v: Partial<View>, tag?: string): void }) {
  const t = out.table!;
  const [q, setQ] = useState('');
  const query = useDeferredValue(q).trim().toLowerCase();
  const nav = useArrows();
  const mine = picked(t, view);
  const manual = mine.length > 0;
  const w = t.axis.labels.length;
  // Числа рядом со строками за тот же период, что и на графике
  const at = choose(t, view, kind).at;
  const sc = useMemo(() => scaleOf(t.y, t.unit), [t]);
  const order = useMemo(() => {
    const v = (i: number) => (Number.isFinite(t.y[i * w + at]) ? t.y[i * w + at] : -Infinity);
    return t.rows.map((_, i) => i).sort((a, b) => v(b) - v(a));
  }, [t, w, at]);
  const on = new Set(manual ? mine : choose(t, view, kind).rows.map((i) => t.rows[i].id));
  const list = query ? order.filter((i) => t.rows[i].label.toLowerCase().includes(query)) : order;
  const flip = (id: string) => {
    const next = on.has(id) ? [...on].filter((x) => x !== id) : [...on, id];
    onView({ rows: next.length ? next : undefined });
  };
  return (
    <div className="picker" {...nav}>
      <Segmented
        fill
        size="s"
        label="Какие строки"
        value={manual ? 'hand' : 'top'}
        options={[
          { id: 'top', label: 'Крупнейшие' },
          { id: 'hand', label: 'Выбрать самому' },
        ]}
        onChange={(v) => onView({ rows: v === 'hand' ? [...on] : undefined })}
      />
      {!manual && <NumberPick label="Сколько строк" value={Math.min(t.rows.length, topOf(view, kind))} min={1} max={Math.min(MAX, t.rows.length)} onChange={(top) => onView({ top }, 'top')} />}
      {manual && (
        <>
          {t.rows.length > 12 && (
            <label className="find">
              <Icon name="search" />
              <input data-focus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти строку" aria-label="Найти строку" enterKeyHint="done" autoComplete="off" />
            </label>
          )}
          <div className="list" role="listbox" aria-label="Строки" aria-multiselectable>
            {list.slice(0, 150).map((i) => {
              const r = t.rows[i];
              const v = t.y[i * w + at];
              return (
                <button key={r.id} type="button" role="option" data-row className="row" aria-selected={on.has(r.id)} disabled={!on.has(r.id) && on.size >= MAX} onClick={() => flip(r.id)}>
                  <span className="row-text">
                    <span>{r.label}</span>
                    <small>{Number.isFinite(v) ? show(v, t.unit, sc) : 'нет данных'}
                      {w > 1 && `, ${period(t.axis.labels[at])}`}</small>
                  </span>
                  <Icon name="check" className="row-check" />
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
