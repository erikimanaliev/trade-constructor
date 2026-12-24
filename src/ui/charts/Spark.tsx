import { useId } from 'react';
import { REST } from './palette';

/** Маленький график без осей: форма ряда рядом с текстом. */
export function Spark({ lines, w = 120, h = 36, fill, className }: { lines: (number | null)[][]; w?: number; h?: number; fill?: boolean; className?: string }) {
  const id = useId();
  const all = lines.flat().filter((v): v is number => v !== null && Number.isFinite(v));
  if (all.length < 2) return null;
  const lo = Math.min(0, ...all);
  const hi = Math.max(...all, lo + 1e-9);
  const path = (y: (number | null)[]) => {
    let s = '';
    let pen = false;
    y.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) return void (pen = false);
      s += `${pen ? 'L' : 'M'}${((i / (y.length - 1)) * (w - 8) + 4).toFixed(1)} ${(h - 4 - ((v - lo) / (hi - lo)) * (h - 8)).toFixed(1)}`;
      pen = true;
    });
    return s;
  };
  const main = lines[0];
  let end = main.length - 1;
  while (end > 0 && (main[end] === null || !Number.isFinite(main[end]!))) end--;
  return (
    <svg className={className} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" key={id}>
      {fill && <path d={`${path(main)}L${((end / (main.length - 1)) * (w - 8) + 4).toFixed(1)} ${h - 4}L4 ${h - 4}Z`} fill="currentColor" fillOpacity={0.07} />}
      {lines
        .slice(1)
        .reverse()
        .map((l, i) => (
          <path key={i} d={path(l)} fill="none" stroke={REST} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
        ))}
      <path d={path(main)} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={(end / (main.length - 1)) * (w - 8) + 4} cy={h - 4 - ((main[end]! - lo) / (hi - lo)) * (h - 8)} r={3} fill="currentColor" />
    </svg>
  );
}
