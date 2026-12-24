import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useFonts } from './hooks';

interface Option<T extends string> {
  id: T;
  label: ReactNode;
  /** Имя для чтения вслух, если на кнопке только значок */
  name?: string;
  disabled?: boolean;
}

/** Переключатель с ползущей плашкой. */
export function Segmented<T extends string>({ value, options, onChange, label, size = 'm', fill }: { value: T; options: Option<T>[]; onChange(v: T): void; label: string; size?: 's' | 'm'; fill?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  const fonts = useFonts();
  const key = options.map((o) => o.id).join();
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const on = el.querySelector<HTMLElement>('[aria-checked="true"]');
      setPill(on ? { x: on.offsetLeft, w: on.offsetWidth } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // ширина кнопок меняется и без ширины ряда: догрузился шрифт, спрятались подписи
    for (const b of el.querySelectorAll('button')) ro.observe(b);
    return () => ro.disconnect();
  }, [value, key, fonts]);
  const keys = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const list = options.filter((o) => !o.disabled);
    const next = list[(list.findIndex((o) => o.id === value) + step + list.length) % list.length];
    onChange(next.id);
    root.current?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.focus();
  };
  return (
    <div ref={root} className="seg" data-size={size} data-fill={fill || undefined} role="radiogroup" aria-label={label} onKeyDown={keys}>
      {pill && <span className="seg-pill" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} />}
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" data-id={o.id} aria-checked={o.id === value} aria-label={o.name} title={o.name} tabIndex={o.id === value ? 0 : -1} disabled={o.disabled} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
