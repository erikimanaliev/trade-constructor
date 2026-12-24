import { useMemo, useState } from 'react';
import { CATALOG_GROUPS, INDICATORS } from '@/engine/catalog';
import type { Flow } from '@/engine/data/trade';
import { date as day, period, plural } from '@/engine/format';
import type { Recipe } from '@/engine/recipe';
import { PRESET_GROUPS, PRESETS, type Preset } from '@/presets';
import { CARDS } from '@/export/sources';
import type { Point } from '@/ui/charts/common';
import { CAT } from '@/ui/charts/palette';
import { Spark } from '@/ui/charts/Spark';
import { TimeChart } from '@/ui/charts/Time';
import { useBaci, usePreviews, useReporting, useSources, type Preview, type SourceInfo } from '@/ui/data';
import { useExplain, useOutcome } from '@/ui/engine';
import { Icon } from '@/ui/icons';
import { Formula } from '@/ui/Math';
import { Countries } from '@/ui/pick/Countries';
import { List } from '@/ui/pick/List';
import { Products } from '@/ui/pick/Products';
import { Years } from '@/ui/pick/Years';
import { mirrorMarks, mirrorYears } from '@/ui/view';
import { Word } from '@/ui/Word';
import { countryWord, FLOWS, productsWord, records, yearsWord } from '@/ui/words';
import { addressOf } from './build/address';

export function Start() {
  return (
    <main>
      <Live />
      <Questions />
      <Everything />
      <Origins />
    </main>
  );
}

/** Живое предложение: каждое подчёркнутое слово меняется, а график и формула пересчитываются. */
function Live() {
  const [flow, setFlow] = useState<Flow>('m');
  const [who, setWho] = useState('RUS');
  const [partner, setPartner] = useState('CHN');
  const [only, setOnly] = useState<string[]>([]);
  const [except, setExcept] = useState<string[]>([]);
  const [years, setYears] = useState<[number, number]>([2012, 2024]);
  const range = useBaci()?.years ?? [2012, 2024];
  const reporting = useReporting();

  const recipe = useMemo<Recipe>(() => ({ v: 1, mode: 'indicator', id: 'share', p: { countries: [who], years, flow, partner, products: only, exceptProducts: except }, view: { chart: 'line' } }), [who, years, flow, partner, only, except]);
  const { out, of, busy, error, retry } = useOutcome(recipe);
  const [at, setAt] = useState<Point | null>(null);

  const t = out?.table;
  const last = useMemo(() => {
    if (!t) return null;
    const y = t.y;
    for (let i = t.axis.labels.length - 1; i >= 0; i--) if (Number.isFinite(y[i])) return { row: t.rows[0].id, period: t.axis.labels[i] };
    return null;
  }, [t]);
  const point = at && t?.axis.labels.includes(at.period) && t.rows[0]?.id === at.row ? at : last;
  const { ex } = useExplain(of, point?.row, point?.period);
  const mirror = mirrorYears([who], reporting, range[0], range[1]).map((m) => m.year);
  const marks = useMemo(() => (t ? mirrorMarks(mirrorYears([who], reporting, Number(t.axis.labels[0]), Number(t.axis.labels[t.axis.labels.length - 1])), 1) : []), [t, who, reporting]);
  const series = useMemo(() => (t?.rows.length ? [{ id: t.rows[0].id, label: t.rows[0].label, color: CAT[0], y: t.y.subarray(0, t.axis.labels.length) }] : []), [t]);

  return (
    <section className="wrap hero">
      <h1 className="hero-lead">Показатели и модели внешней торговли на открытых данных. Без кода, с формулами и источниками.</h1>
      <p className="sentence">
        Доля{' '}
        <Word label="Партнёр" value={countryWord(partner, 'g')} width={400}>
          {(close) => <Countries value={[partner]} max={1} unions taken={[who]} onChange={([v]) => setPartner(v)} onDone={close} />}
        </Word>{' '}
        в{' '}
        <Word label="Поток" value={FLOWS[flow].p}>
          {(close) => <List label="Поток" value={flow} options={(['m', 'x', 'turnover'] as const).map((id) => ({ id, label: FLOWS[id].n, what: FLOWS[id].what }))} onPick={(v) => (setFlow(v), close())} />}
        </Word>{' '}
        <Word label="Страна" value={countryWord(who, 'g')} width={400}>
          {(close) => <Countries value={[who]} max={1} unions taken={[partner]} onChange={([v]) => setWho(v)} onDone={close} />}
        </Word>{' '}
        по{' '}
        <Word label="Товары" value={productsWord(only, except)} width={440}>
          {(close) => <Products only={only} except={except} onChange={(a, b) => (setOnly(a), setExcept(b))} onDone={close} />}
        </Word>{' '}
        за{' '}
        <Word label="Годы" value={yearsWord(years)} width={380}>
          {() => <Years value={years} range={range as [number, number]} mirror={mirror} onChange={setYears} min={2} />}
        </Word>{' '}
        годы
      </p>
      <div className="hero-body">
        <div className="hero-chart" data-busy={(busy && !!out) || undefined}>
          {error ? (
            <div className="hero-fault">
              <p>
                <b>{error.title}</b>
              </p>
              <p>{error.text}</p>
              <button type="button" className="btn btn-soft" onClick={retry}>
                Повторить
              </button>
            </div>
          ) : t && series.length ? (
            <TimeChart title={out!.title} axis={t.axis} series={series} unit={t.unit} kind="line" marks={marks} at={point} onAt={setAt} height={380} big />
          ) : (
            <div className="chart-wait" style={{ height: 380 }} />
          )}
        </div>
        <aside className="hero-side">
          <div className="hero-say">
            {(out?.say ?? []).slice(0, 2).map((s) => (
              <p key={s}>{s}</p>
            ))}
          </div>
          {ex && point && (
            <div className="hero-math">
              <p className="hint">Расчёт за {period(point.period, true)}, нажмите на другую точку графика</p>
              <div className="formula-scroll">
                <Formula f={ex.formula} size="l" />
              </div>
            </div>
          )}
          <a className="btn btn-main" href={addressOf(recipe)}>
            Продолжить в конструкторе
          </a>
        </aside>
      </div>
    </section>
  );
}

function Questions() {
  const previews = usePreviews();
  if (!PRESETS.length) return null;
  return (
    <section className="wrap part-big" id="gotovoe">
      <h2>Готовые расчёты</h2>
      <p className="lead">Откройте любой и меняйте в нём что угодно: страну, товар, годы, метод.</p>
      {PRESET_GROUPS.map((g) => {
        const list = PRESETS.filter((p) => p.group === g.id);
        return list.length ? (
          <div key={g.id} className="qs">
            <h3>{g.name}</h3>
            <ul>
              {list.map((p) => (
                <Question key={p.id} p={p} v={previews?.[p.id]} />
              ))}
            </ul>
          </div>
        ) : null;
      })}
    </section>
  );
}

function Question({ p, v }: { p: Preset; v?: Preview }) {
  return (
    <li>
      <a className="q" href={`#/k/${p.id}`}>
        <span className="q-text">
          <b>{p.question}</b>
          <small>{p.lead}</small>
        </span>
        <span className="q-pic" aria-hidden="true">
          {v?.spark && <Spark lines={Array.isArray(v.spark[0]) ? (v.spark as number[][]) : [v.spark as number[]]} w={168} h={52} fill />}
          {v?.bars && <MiniBars bars={v.bars} />}
        </span>
        <span className="q-value">
          {v?.value && <b>{v.value}</b>}
          {v?.note && <small>{v.note}</small>}
        </span>
      </a>
    </li>
  );
}

function MiniBars({ bars }: { bars: NonNullable<Preview['bars']> }) {
  const list = bars.slice(0, 5);
  const max = Math.max(...list.map((b) => Math.abs(b.value)), 1e-12);
  return (
    <span className="mini">
      {list.map((b) => (
        <span key={b.label} style={{ width: `${Math.max(2, (Math.abs(b.value) / max) * 100)}%` }} data-neg={b.value < 0 || undefined} />
      ))}
    </span>
  );
}

/** Весь каталог словами: видно, что внутри, и любой показатель открывается сразу. */
function Everything() {
  return (
    <section className="wrap part-big">
      <h2>
        {INDICATORS.length} {plural(INDICATORS.length, 'показатель', 'показателя', 'показателей')} в каталоге
      </h2>
      <p className="lead">
        У каждого есть формула, условия применения и литература. Чего нет, можно собрать самому в режиме «Своя формула».{' '}
        <a href="#/m">Описания методов</a>
      </p>
      <div className="all">
        {CATALOG_GROUPS.map((g) => (
          <div key={g.id}>
            <h3>{g.name}</h3>
            <p>{g.what}</p>
            <ul>
              {INDICATORS.filter((i) => i.group === g.id).map((i) => (
                <li key={i.id}>
                  <a href={`#/k/i/${i.id}`} title={i.short}>
                    {i.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function Origins() {
  const sources = useSources();
  const rows: [string, string][] = [
    ['baci', CARDS.baci.name],
    ['comtrade', CARDS.comtrade.name],
    ['wb', CARDS.wb.name],
    ['cbr-trade', CARDS.cbr.name],
    ['gravity', CARDS.gravity.name],
    ['brent', CARDS.brent.name],
  ];
  return (
    <section className="wrap part-big">
      <h2>Откуда данные</h2>
      <p className="lead">
        Каждый набор проверяется в дни, когда источник обычно публикует новое. Если новых данных нет или они выглядят сломанными, сайт остаётся на прежней версии. <a href="#/data">Подробнее</a>
      </p>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Источники данных">
        <table className="table origins">
          <thead>
            <tr>
              <th scope="col">Источник</th>
              <th scope="col">Период</th>
              <th scope="col">Записей</th>
              <th scope="col">Выпуск данных</th>
              <th scope="col">Следующая проверка</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, name]) => {
              const s: SourceInfo | undefined = sources?.[id];
              return (
                <tr key={id}>
                  <th scope="row">{name}</th>
                  <td>{s ? [...new Set(s.period.map((p) => period(p)))].join('–') : ''}</td>
                  <td>{s ? records(s.records).replace(/ запис\S+$/, '').replace(/\u00a0запис\S+$/, '') : ''}</td>
                  <td>{s ? (s.released ? day(s.released) : `версия ${s.version}`) : ''}</td>
                  <td>{s?.next ? day(s.next) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="start-end">
        <a className="btn btn-main" href="#/k">
          Открыть конструктор
          <Icon name="right" size={18} />
        </a>
      </p>
    </section>
  );
}
