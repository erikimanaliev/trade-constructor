import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { MAIN_FROM } from '@/engine/long';
import { Icon } from '../icons';

interface Props {
  value: [number, number];
  /** Что есть в данных */
  range: [number, number];
  onChange(v: [number, number]): void;
  single?: boolean;
  /** Наименьшая длина отрезка */
  min?: number;
  /** Годы, которые собраны по отчётам партнёров */
  mirror?: number[];
}

/** Лента лет: проводим по ней пальцем или мышью, края можно двигать стрелками. */
export function Years({ value, range, onChange, single, min = 1, mirror = [] }: Props) {
  const [from, to] = range;
  const list = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const [a, b] = value;
  const start = useRef<number | null>(null);
  const [draft, setDraft] = useState<[number, number] | null>(null);
  const [x, y] = draft ?? [a, b];
  const box = useRef<HTMLDivElement>(null);

  const yearAt = (e: PointerEvent) => {
    const cells = [...box.current!.querySelectorAll<HTMLElement>('[data-year]')];
    let best = cells[0];
    let d = Infinity;
    for (const c of cells) {
      const r = c.getBoundingClientRect();
      const k = Math.hypot(e.clientX - (r.left + r.width / 2), (e.clientY - (r.top + r.height / 2)) * 2);
      if (k < d) [d, best] = [k, c];
    }
    return Number(best.dataset.year);
  };
  const fit = (p: number, q: number): [number, number] => {
    let [lo, hi] = p < q ? [p, q] : [q, p];
    if (hi - lo + 1 < min) (hi = Math.min(to, lo + min - 1)), (lo = Math.max(from, hi - min + 1));
    return [lo, hi];
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button || !(e.target as HTMLElement).closest('[data-year]')) return;
    const t = yearAt(e);
    if (single) return onChange([t, t]);
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = t;
    setDraft([t, t]);
  };
  const move = (e: PointerEvent) => {
    if (start.current === null) return;
    const t = yearAt(e);
    setDraft(t < start.current ? [t, start.current] : [start.current, t]);
  };
  const up = () => {
    if (start.current === null || !draft) return;
    const s = start.current;
    start.current = null;
    setDraft(null);
    // Простое нажатие двигает ближний край, а протяжка задаёт отрезок целиком
    onChange(draft[0] === draft[1] ? (s <= a || (s < b && s - a <= b - s) ? fit(s, b) : fit(a, s)) : fit(draft[0], draft[1]));
  };
  const step = (edge: 0 | 1) => (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    if (single) return onChange([Math.max(from, Math.min(to, a + d)), Math.max(from, Math.min(to, a + d))]);
    const next: [number, number] = edge ? [a, Math.max(a + min - 1, Math.min(to, b + d))] : [Math.min(b - min + 1, Math.max(from, a + d)), b];
    onChange(next);
  };
  const handle = (edge: 0 | 1) => (
    <span role="slider" tabIndex={0} data-focus={edge === 0 || undefined} className="year-edge" aria-label={single ? 'Год' : edge ? 'Последний год' : 'Первый год'} aria-valuemin={from} aria-valuemax={to} aria-valuenow={edge ? y : x} onKeyDown={step(edge)}>
      {edge ? y : x}
    </span>
  );

  return (
    <div className="picker years">
      <div className="years-now">
        {handle(0)}
        {!single && (
          <>
            <span aria-hidden="true">–</span>
            {handle(1)}
          </>
        )}
      </div>
      <div ref={box} className="years-strip" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => ((start.current = null), setDraft(null))}>
        {list.map((t) => (
          <span key={t} data-year={t} className="year" data-on={(t >= x && t <= y) || undefined} data-edge={t === x || t === y || undefined} data-mirror={mirror.includes(t) || undefined}>
            {t}
          </span>
        ))}
      </div>
      {!single && (
        <div className="picked">
          <button type="button" className="chip" aria-pressed={a === from && b === to} onClick={() => onChange([from, to])}>
            Все годы
          </button>
          {from < MAIN_FROM && MAIN_FROM < to && (
            <button type="button" className="chip" aria-pressed={a === MAIN_FROM && b === to} onClick={() => onChange([MAIN_FROM, to])}>
              {`С ${MAIN_FROM} года`}
            </button>
          )}
          {[10, 5].map(
            (n) =>
              n >= min &&
              to - n + 1 > from && (
                <button key={n} type="button" className="chip" aria-pressed={a === to - n + 1 && b === to} onClick={() => onChange([to - n + 1, to])}>
                  {n === 10 ? 'Последние 10 лет' : 'Последние 5 лет'}
                </button>
              ),
          )}
        </div>
      )}
      {mirror.length > 0 && (
        <p className="hint hint-icon">
          <Icon name="info" size={16} />
          Годы с чертой снизу посчитаны по отчётам партнёров.
        </p>
      )}
    </div>
  );
}
