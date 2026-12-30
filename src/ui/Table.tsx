import { useMemo, useState } from 'react';
import { fmt, period, sci } from '@/engine/format';
import type { ColumnsResult, TableResult } from '@/engine/outcome';
import { digitsOf, scaleOf, show, TINY } from '@/engine/unit';
import type { Point } from './charts/common';
import { Icon } from './icons';

const STEP = 12;

/** Таблица «строки × периоды». Нажатие на число открывает его расчёт. */
export function ResultTable({ t, at, onAt }: { t: TableResult; at?: Point | null; onAt?(p: Point): void }) {
  const w = t.axis.labels.length;
  const [sort, setSort] = useState<{ c: number; up: boolean } | null>(null);
  const [limit, setLimit] = useState(STEP);
  const sc = useMemo(() => scaleOf(t.y, t.unit), [t]);
  const max = useMemo(() => {
    let m = 0;
    for (const v of t.y) if (Number.isFinite(v)) m = Math.max(m, Math.abs(v / sc.div));
    return m;
  }, [t, sc]);
  /** Даже самое большое число таблицы обычной записью стало бы нулём */
  const tiny = max > 0 && max < TINY;
  const d = useMemo(() => {
    const base = digitsOf(t.unit);
    return t.unit.k === 'money' && max < 10 ? 2 : tiny ? 0 : max && max < 10 ** -base ? Math.min(8, base + 3) : base;
  }, [t, max, tiny]);
  const order = useMemo(() => {
    const idx = t.rows.map((_, i) => i);
    if (!sort) return idx;
    const at = (i: number) => (sort.c < 0 ? 0 : t.y[i * w + sort.c]);
    return idx.sort((a, b) => {
      if (sort.c < 0) return t.rows[a].label.localeCompare(t.rows[b].label, 'ru') * (sort.up ? 1 : -1);
      const [x, y] = [at(a), at(b)];
      if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y));
      return sort.up ? x - y : y - x;
    });
  }, [t, sort, w]);
  // На оси времени новые периоды справа, но видеть их хочется сразу: таблица открывается прокрученной к концу
  const end = (el: HTMLDivElement | null) => {
    if (el && !el.dataset.ready) {
      el.dataset.ready = '1';
      el.scrollLeft = el.scrollWidth;
    }
  };
  const head = (c: number, text: string) => (
    <button type="button" onClick={() => setSort((s) => (s?.c === c ? (s.up === c < 0 ? { c, up: !s.up } : null) : { c, up: c < 0 }))}>
      {text}
      <Icon name={sort?.c === c && sort.up ? 'up' : 'down'} size={14} />
    </button>
  );
  const unit = sc.label && t.unit.k !== 'index' && t.unit.k !== 'hhi' ? sc.label : '';
  return (
    <div className="table-box">
      <div className="table-scroll" ref={end} tabIndex={0} role="region" aria-label="Таблица результата">
        <table className="table">
          <thead>
            <tr>
              <th scope="col" aria-sort={sort?.c === -1 ? (sort.up ? 'ascending' : 'descending') : undefined}>
                {head(-1, unit || 'Строка')}
              </th>
              {t.axis.labels.map((l, c) => (
                <th key={l || c} scope="col" aria-sort={sort?.c === c ? (sort.up ? 'ascending' : 'descending') : undefined}>
                  {head(c, l ? period(l) : 'Значение')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.slice(0, limit).map((i) => (
              <tr key={t.rows[i].id}>
                <th scope="row" title={t.rows[i].label}>
                  {t.rows[i].label}
                </th>
                {t.axis.labels.map((l, c) => {
                  const v = t.y[i * w + c];
                  const on = at?.row === t.rows[i].id && at.period === l;
                  return (
                    <td key={l || c} data-on={on || undefined}>
                      {Number.isFinite(v) ? (
                        <button type="button" onClick={() => onAt?.({ row: t.rows[i].id, period: l })} aria-label={`${t.rows[i].label}, ${period(l)}: ${show(v, t.unit, sc)}. Показать расчёт`}>
                          {tiny && v ? sci(v / sc.div) : fmt(v / sc.div, d, true)}
                        </button>
                      ) : (
                        <span className="none" title="Нет данных">
                          –
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {t.rows.length > limit && (
        <button type="button" className="btn btn-soft" onClick={() => setLimit(limit + (limit < 60 ? 48 : 200))}>
          Показать ещё {Math.min(limit < 60 ? 48 : 200, t.rows.length - limit)} из {fmt(t.rows.length - limit, 0)}
        </button>
      )}
    </div>
  );
}

/** Срез: у каждой строки несколько разных показателей. */
export function ColumnsTable({ t }: { t: ColumnsResult }) {
  const n = t.cols.length;
  const first = t.cols.findIndex((c) => c.id === t.sort);
  const [sort, setSort] = useState<{ c: number; up: boolean } | null>(null);
  const [limit, setLimit] = useState(STEP);
  const scales = useMemo(() => t.cols.map((c, k) => scaleOf(t.rows.map((_, i) => t.y[i * n + k]), c.unit)), [t, n]);
  const order = useMemo(() => {
    const idx = t.rows.map((_, i) => i);
    if (!sort) return idx;
    return idx.sort((a, b) => {
      const [x, y] = [t.y[a * n + sort.c], t.y[b * n + sort.c]];
      if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y));
      return sort.up ? x - y : y - x;
    });
  }, [t, sort, n]);
  return (
    <div className="table-box">
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Таблица результата">
        <table className="table table-cols">
          <thead>
            <tr>
              <th scope="col">Строка</th>
              {t.cols.map((c, k) => (
                <th key={c.id} scope="col" title={c.what} aria-sort={(sort?.c ?? first) === k ? (sort?.up ? 'ascending' : 'descending') : undefined}>
                  <button type="button" onClick={() => setSort((s) => (s?.c === k ? { c: k, up: !s.up } : { c: k, up: false }))}>
                    {c.label}
                    <Icon name={sort?.c === k && sort.up ? 'up' : 'down'} size={14} />
                  </button>
                </th>
              ))}
              {t.texts?.map((x) => (
                <th key={x.id} scope="col" className="words">
                  {x.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.slice(0, limit).map((i) => (
              <tr key={t.rows[i].id}>
                <th scope="row" title={t.rows[i].label}>
                  {t.rows[i].label}
                </th>
                {t.cols.map((c, k) => {
                  const v = t.y[i * n + k];
                  return <td key={c.id}>{Number.isFinite(v) ? show(v, c.unit, scales[k]) : <span className="none">–</span>}</td>;
                })}
                {t.texts?.map((x) => (
                  <td key={x.id} className="words">
                    {x.v[i]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {t.rows.length > limit && (
        <button type="button" className="btn btn-soft" onClick={() => setLimit(limit + 48)}>
          Показать ещё {Math.min(48, t.rows.length - limit)} из {fmt(t.rows.length - limit, 0)}
        </button>
      )}
    </div>
  );
}
