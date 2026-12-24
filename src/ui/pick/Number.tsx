import { fmt } from '@/engine/format';
import { Icon } from '../icons';

/** Число с кнопками и ползунком. */
export function NumberPick({ value, min, max, step = 1, hint, label, onChange }: { value: number; min: number; max: number; step?: number; hint?: string; label: string; onChange(v: number): void }) {
  const set = (v: number) => onChange(Math.max(min, Math.min(max, Math.round(v / step) * step)));
  return (
    <div className="picker number">
      <div className="number-row">
        <button type="button" className="round" aria-label="Меньше" disabled={value <= min} onClick={() => set(value - step)}>
          <Icon name="minus" />
        </button>
        <output className="number-now">{max > 1900 && min > 1900 ? value : fmt(value, 2)}</output>
        <button type="button" className="round" aria-label="Больше" disabled={value >= max} onClick={() => set(value + step)}>
          <Icon name="plus" />
        </button>
      </div>
      <input data-focus type="range" className="range" min={min} max={max} step={step} value={value} aria-label={label} style={{ ['--p' as string]: `${((value - min) / (max - min || 1)) * 100}%` }} onChange={(e) => set(Number(e.target.value))} />
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}
