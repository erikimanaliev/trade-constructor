import { lazy, Suspense, useMemo, useRef, useState, type RefObject } from 'react';
import { period as say } from '@/engine/format';
import type { Outcome } from '@/engine/outcome';
import type { ChartKind, View } from '@/engine/recipe';
import { scaleOf } from '@/engine/unit';
import { BarChart } from './charts/Bars';
import type { Mark, Point } from './charts/common';
import { HeatChart } from './charts/Heat';
import { REST, useColors } from './charts/palette';
import { TimeChart } from './charts/Time';
import { Icon } from './icons';
import { choose, rowOf, seriesOf } from './view';

const ScatterChart = lazy(() => import('./charts/Scatter').then((m) => ({ default: m.ScatterChart })));
const CoefChart = lazy(() => import('./charts/Model').then((m) => ({ default: m.CoefChart })));
const PathChart = lazy(() => import('./charts/Model').then((m) => ({ default: m.PathChart })));

interface Props {
  out: Outcome;
  kind: Exclude<ChartKind, 'table'>;
  view: View;
  onView(v: Partial<View>): void;
  marks?: Mark[];
  at?: Point | null;
  onAt?(p: Point): void;
  svg?: RefObject<SVGSVGElement | null>;
  height?: number;
}

/** Превращает готовый ответ в график выбранного вида. */
export function ResultChart({ out, kind, view, onView, marks, at, onAt, svg, height }: Props) {
  const t = out.table;
  const chosen = useMemo(() => (t ? choose(t, view, kind) : null), [t, view, kind]);
  const colour = useColors(useMemo(() => (t && chosen ? chosen.rows.map((i) => t.rows[i].id) : []), [t, chosen]));
  const series = useMemo(
    () => (t && chosen ? seriesOf(t, chosen, kind, colour, REST) : []),
    // Цвета закреплены за строками внутри useColors, сама функция каждый раз новая
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, chosen, kind],
  );
  const bars = useMemo(() => {
    if (kind !== 'bar') return [];
    if (out.columns) {
      const c = out.columns;
      const k = Math.max(0, c.cols.findIndex((x) => x.id === (c.bar ?? c.sort)));
      const all = c.rows
        .map((r, i) => ({ id: r.id, label: r.label, value: c.y[i * c.cols.length + k] }))
        .filter((b) => Number.isFinite(b.value));
      // Рисуем не тот столбец, по которому выбраны строки: порядок строк уже готов
      if (c.bar) return all.slice(0, view.top ?? 15);
      return all
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
        .slice(0, view.top ?? 15)
        .sort((a, b) => b.value - a.value);
    }
    return t && chosen ? chosen.rows.map((i) => ({ id: t.rows[i].id, label: t.rows[i].label, value: rowOf(t, i)[chosen.at] })) : [];
  }, [kind, out, t, chosen, view.top]);
  const scale = useMemo(() => (t ? scaleOf(t.y, t.unit) : undefined), [t]);

  if (out.model) {
    const m = out.model;
    return (
      <Suspense fallback={<div className="chart-wait" style={{ height: 320 }} />}>
        {kind === 'fit' && m.fit ? (
          <ScatterChart svg={svg} title="Факт и модель" diagonal dots={m.fit.x.map((x, i) => ({ id: String(i), label: m.fit!.label[i], x, y: m.fit!.y[i] }))} x={{ label: m.fit.xLabel, unit: { k: 'num' }, log: m.fit.log }} y={{ label: m.fit.yLabel, unit: { k: 'num' }, log: m.fit.log }} named={0} />
        ) : kind === 'irf' && m.paths ? (
          <div className="paths">
            {m.paths.map((p, i) => (
              <PathChart key={p.title} path={p} svg={i ? undefined : svg} />
            ))}
          </div>
        ) : (
          <CoefChart title={out.title} cols={m.cols} svg={svg} />
        )}
      </Suspense>
    );
  }
  if (kind === 'scatter' && out.columns?.scatter) {
    const c = out.columns;
    const s = c.scatter!;
    const [x, y, z] = [s.x, s.y, s.size].map((id) => c.cols.findIndex((k) => k.id === id));
    const n = c.cols.length;
    return (
      <Suspense fallback={<div className="chart-wait" style={{ height: 420 }} />}>
        <ScatterChart
          svg={svg}
          title={out.title}
          dots={c.rows.map((r, i) => ({ id: r.id, label: r.label, x: c.y[i * n + x], y: c.y[i * n + y], size: z >= 0 ? c.y[i * n + z] : undefined }))}
          x={{ label: c.cols[x].label, unit: c.cols[x].unit, log: view.log }}
          y={{ label: c.cols[y].label, unit: c.cols[y].unit, log: view.log }}
          sizeLabel={z >= 0 ? { label: c.cols[z].label, unit: c.cols[z].unit } : undefined}
        />
      </Suspense>
    );
  }
  if (kind === 'bar') {
    const p = t && chosen ? t.axis.labels[chosen.at] : '';
    return (
      <>
        {t && t.axis.labels.length > 1 && chosen && <PeriodBar labels={t.axis.labels} at={chosen.at} onChange={(i) => onView({ at: t.axis.labels[i] })} />}
        <BarChart svg={svg} title={out.title} bars={bars} unit={t?.unit ?? out.columns!.cols.find((c) => c.id === (out.columns!.bar ?? out.columns!.sort))?.unit ?? { k: 'num' }} scale={scale} at={at?.period === p ? at.row : null} onAt={t ? (row) => onAt?.({ row, period: p }) : undefined} />
      </>
    );
  }
  if (!t) return null;
  if (kind === 'heat') {
    const near1 = t.unit.k === 'ratio' && /RCA|преимуществ|advantage/i.test(out.title);
    return <HeatChart svg={svg} title={out.title} axis={t.axis} series={series} unit={t.unit} middle={near1 ? 1 : undefined} at={at} onAt={onAt} />;
  }
  const mode = kind === 'area' || kind === 'share' ? kind : 'line';
  return <TimeChart svg={svg} title={out.title} axis={t.axis} series={series} unit={t.unit} kind={mode} log={view.log && mode === 'line'} marks={marks} bands={out.bands} at={at} onAt={(p) => p.row !== 'other' && onAt?.(p)} height={height} />;
}

/** Ползунок периода для столбцов: можно протащить или запустить по годам. */
export function PeriodBar({ labels, at, onChange }: { labels: string[]; at: number; onChange(i: number): void }) {
  const [on, setOn] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  const now = useRef(at);
  now.current = at;
  const stop = () => {
    clearInterval(timer.current);
    setOn(false);
  };
  const play = () => {
    if (on) return stop();
    let i = at >= labels.length - 1 ? 0 : at + 1;
    onChange(i);
    setOn(true);
    timer.current = setInterval(() => {
      i = now.current + 1;
      if (i >= labels.length) return stop();
      onChange(i);
      if (i === labels.length - 1) stop();
    }, 900);
  };
  return (
    <div className="period">
      <button type="button" className="round" aria-label={on ? 'Остановить' : 'Показать по годам'} onClick={play}>
        <Icon name={on ? 'pause' : 'play'} />
      </button>
      <output className="period-now">{say(labels[at])}</output>
      <input
        type="range"
        className="range"
        min={0}
        max={labels.length - 1}
        value={at}
        aria-label="Период"
        aria-valuetext={say(labels[at], true)}
        style={{ ['--p' as string]: `${(at / (labels.length - 1)) * 100}%` }}
        onChange={(e) => {
          stop();
          onChange(Number(e.target.value));
        }}
      />
    </div>
  );
}
