import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Axis } from '@/engine/data/grid';
import { period as say } from '@/engine/format';
import { Icon } from '../icons';
import { Panel } from '../Panel';

interface Props {
  axis: Axis;
  /** Номер выбранного периода */
  at: number;
  onChange(i: number): void;
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** За какой год или месяц стоят столбцы. Стрелки влево и вправо листают периоды, не открывая список. */
export function PeriodPick({ axis, at, onChange }: Props) {
  const { labels } = axis;
  const months = axis.kind === 'month';
  const name = months ? 'Месяц' : 'Год';
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [keyed, setKeyed] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="period"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          setKeyed(e.detail === 0);
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          const next = at + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0);
          if (next === at) return;
          e.preventDefault();
          if (labels[next] !== undefined) onChange(next);
        }}
      >
        <span>{name}</span>
        <b>{say(labels[at])}</b>
        <Icon name="down" size={18} className="turn" />
      </button>
      <Panel open={open} onClose={close} anchor={ref} title={name} width={months ? 340 : 296} instant={keyed} align="end">
        <Periods
          labels={labels}
          months={months}
          name={name}
          at={at}
          onChange={onChange}
          onPick={(i) => {
            onChange(i);
            close();
          }}
        />
      </Panel>
    </>
  );
}

/** Сетка периодов: месяцы разложены по годам. Стрелки сразу меняют график, нажатие выбирает и закрывает список. */
function Periods({ labels, months, name, at, onChange, onPick }: { labels: string[]; months: boolean; name: string; at: number; onChange(i: number): void; onPick(i: number): void }) {
  const box = useRef<HTMLDivElement>(null);
  // Высоту панель получает уже после вставки, поэтому к выбранному месяцу прокручиваем в следующем кадре
  useEffect(() => {
    const frame = requestAnimationFrame(() => void box.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, []);
  const groups = new Map<string, number[]>();
  labels.forEach((l, i) => {
    const key = months ? l.slice(0, 4) : '';
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  const keys = (e: KeyboardEvent) => {
    const last = labels.length - 1;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? last : STEP[e.key] ? Math.max(0, Math.min(last, at + STEP[e.key])) : null;
    if (next === null) return;
    e.preventDefault();
    onChange(next);
    box.current?.querySelector<HTMLElement>(`[data-i="${next}"]`)?.focus();
  };
  return (
    <div ref={box} className="periods" role="radiogroup" aria-label={name} onKeyDown={keys}>
      {[...groups].map(([year, list]) => (
        <div key={year}>
          {year && (
            <p className="periods-year" aria-hidden="true">
              {year}
            </p>
          )}
          <div className="periods-grid" data-months={months || undefined}>
            {list.map((i) => (
              <button key={labels[i]} type="button" role="radio" className="year" data-i={i} data-focus={i === at || undefined} data-edge={i === at || undefined} aria-checked={i === at} aria-label={say(labels[i], true)} tabIndex={i === at ? 0 : -1} onClick={() => onPick(i)}>
                {months ? say(labels[i]).split(' ')[0] : labels[i]}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
