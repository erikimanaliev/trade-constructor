import { useMemo } from 'react';
import { period } from '@/engine/format';
import type { TableResult } from '@/engine/outcome';
import { scaleOf, show } from '@/engine/unit';
import type { Point } from '@/ui/charts/common';
import { Roll } from '@/ui/Roll';

/** Ответ одним крупным числом. Только для одного ряда по времени: там понятно, какое число главное. */
export function BigNumber({ t, at }: { t: TableResult; at: Point | null }) {
  const sc = useMemo(() => scaleOf(t.y, t.unit), [t]);
  const v = at && t.rows.length === 1 && t.axis.labels.length > 1 ? t.y[t.axis.labels.indexOf(at.period)] : NaN;
  if (!at || !Number.isFinite(v)) return null;
  return (
    <p className="big">
      <Roll value={v} text={(x) => show(x, t.unit, sc)} className="big-value" />
      <span className="big-when">{period(at.period, true)}</span>
    </p>
  );
}
