import type { ModelResult } from '@/engine/outcome';

type Path = Pick<NonNullable<ModelResult['paths']>[number], 'x' | 'at' | 'mark' | 'markAt'>;

/**
 * Где стоят точки графика по времени. Если у точек есть место на оси, расстояния по календарю: между 2018 и 2022 годом
 * вдвое больше места, чем между 2016 и 2018. Отметка события видна, даже если за сам год события данных нет.
 */
export function placeOf(path: Path, x0: number, x1: number): { x(i: number): number; mark: number | null } {
  const at = path.at ?? path.x.map((_, i) => i);
  const [from, to] = [Math.min(at[0], path.markAt ?? Infinity), Math.max(at[at.length - 1], path.markAt ?? -Infinity)];
  const place = (v: number) => x0 + ((v - from) * (x1 - x0)) / (to - from || 1);
  const own = path.mark ? path.x.indexOf(path.mark) : -1;
  return { x: (i) => place(at[i]), mark: path.markAt !== undefined ? place(path.markAt) : own >= 0 ? place(at[own]) : null };
}

/** Точки, которые можно нарисовать, и сколько настоящих чисел логарифмическая шкала показать не может */
export function visible<T extends { x: number; y: number }>(dots: T[], logX?: boolean, logY?: boolean): { ok: T[]; lost: number } {
  const real = dots.filter((d) => Number.isFinite(d.x) && Number.isFinite(d.y));
  const ok = real.filter((d) => (!logX || d.x > 0) && (!logY || d.y > 0));
  return { ok, lost: real.length - ok.length };
}
