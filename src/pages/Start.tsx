import { useMemo, useRef, useState } from 'react';
import { CATALOG_GROUPS, INDICATORS } from '@/engine/catalog';
import type { Flow } from '@/engine/data/trade';
import { date as day, period, plural } from '@/engine/format';
import { en } from '@/i18n/t';
import { MAIN_FROM, withYears } from '@/engine/long';
import type { Recipe } from '@/engine/recipe';
import { PRESET_GROUPS, PRESETS, type Preset } from '@/presets';
import type { Point } from '@/ui/charts/common';
import { CAT } from '@/ui/charts/palette';
import { Spark } from '@/ui/charts/Spark';
import { TimeChart } from '@/ui/charts/Time';
import { useBaciYears, usePreviews, useReporting, useSources, type Preview } from '@/ui/data';
import { useExplain, useOutcome } from '@/ui/engine';
import { Icon } from '@/ui/icons';
import { Formula } from '@/ui/Math';
import { calm } from '@/ui/hooks';
import { gsap, Rise, useGSAP } from '@/ui/motion';
import { Segmented } from '@/ui/Segmented';
import { Countries } from '@/ui/pick/Countries';
import { List } from '@/ui/pick/List';
import { Products } from '@/ui/pick/Products';
import { Years } from '@/ui/pick/Years';
import { mirrorMarks, mirrorYears } from '@/ui/view';
import { Word } from '@/ui/Word';
import { countryWord, FLOWS, productsWord, yearsWord } from '@/ui/words';
import { addressOf } from './build/address';
import { Poster } from './Poster';

export function Start() {
  return (
    <main>
      <Poster />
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
  const range = useBaciYears();
  const reporting = useReporting(years[0] < MAIN_FROM);

  const recipe = useMemo<Recipe>(() => ({ v: 1, mode: 'indicator', id: 'share', p: withYears({ countries: [who], years, flow, partner, products: only, exceptProducts: except }, years), view: { chart: 'line' } }), [who, years, flow, partner, only, except]);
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

  const partnerWord = (
    <Word label="Партнёр" value={countryWord(partner, 'g')} width={400}>
      {(close) => <Countries value={[partner]} max={1} unions taken={[who]} onChange={([v]) => setPartner(v)} onDone={close} />}
    </Word>
  );
  const flowWord = (
    <Word label="Поток" value={FLOWS[flow].p}>
      {(close) => <List label="Поток" value={flow} options={(['m', 'x', 'turnover'] as const).map((id) => ({ id, label: FLOWS[id].n, what: FLOWS[id].what }))} onPick={(v) => (setFlow(v), close())} />}
    </Word>
  );
  const whoWord = (
    <Word label="Страна" value={countryWord(who, 'g')} width={400}>
      {(close) => <Countries value={[who]} max={1} unions taken={[partner]} onChange={([v]) => setWho(v)} onDone={close} />}
    </Word>
  );
  const goodsWord = (
    <Word label="Товары" value={productsWord(only, except)} width={440}>
      {(close) => <Products long={years[0] < MAIN_FROM} only={only} except={except} onChange={(a, b) => (setOnly(a), setExcept(b))} onDone={close} />}
    </Word>
  );
  const yearsPick = (
    <Word label="Годы" value={yearsWord(years)} width={380}>
      {() => <Years value={years} range={range} mirror={mirror} onChange={setYears} min={2} />}
    </Word>
  );

  // Порядок слов в языках разный, сами слова-кнопки одни и те же
  return (
    <section className="wrap hero">
      <h2 className="sr">Попробуйте прямо здесь</h2>
      <p className="hero-lead">Нажмите на слово в овале: график и формула пересчитаются.</p>
      <p className="sentence">
        {en() ? (
          <>
            Share of {partnerWord} in the {flowWord} {whoWord} for {goodsWord} in {yearsPick}
          </>
        ) : (
          <>
            Доля {partnerWord} в {flowWord} {whoWord} по {goodsWord} за {yearsPick} годы
          </>
        )}
      </p>
      <div className="hero-body">
        <div className="hero-chart" data-busy={(busy && !!out) || undefined}>
          {error ? (
            <div className="hero-fault">
              <p>
                <b>{error.title}</b>
              </p>
              <p>{error.text}</p>
              {error.swap?.map((s) => (
                <button key={s.label} type="button" className="btn btn-main" onClick={() => setYears(s.years)}>
                  {s.label}
                </button>
              ))}
              <button type="button" className="btn btn-soft" onClick={retry}>
                Повторить
              </button>
            </div>
          ) : t && series.length ? (
            <TimeChart title={out!.title} axis={t.axis} series={series} unit={t.unit} kind="line" marks={marks} at={point} onAt={setAt} height={420} big />
          ) : (
            <div className="chart-wait" style={{ height: 420 }} />
          )}
        </div>
        <aside className="hero-side">
          <div className="hero-say">
            {(out?.say ?? []).slice(0, 1).map((s) => (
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
          <a className="btn btn-line" href={addressOf(recipe)}>
            Продолжить в конструкторе
          </a>
        </aside>
      </div>
    </section>
  );
}

function Questions() {
  const previews = usePreviews();
  const [group, setGroup] = useState<string>(PRESET_GROUPS[0].id);
  const list = useRef<HTMLUListElement>(null);
  const shown = useRef(group);
  // Новая тема встаёт строка за строкой, как табло. При первом показе ничего не движется
  useGSAP(
    () => {
      if (shown.current === group) return;
      shown.current = group;
      if (!calm()) gsap.from(list.current!.children, { opacity: 0, y: 14, duration: 0.45, stagger: 0.04, ease: 'power3.out', clearProps: 'all' });
    },
    { dependencies: [group] },
  );
  if (!PRESETS.length) return null;
  return (
    <section className="wrap part-big" id="gotovoe">
      <Rise>Готовые расчёты</Rise>
      <p className="lead">Откройте любой и меняйте в нём что угодно: страну, товар, годы, метод.</p>
      <div className="qs">
        <Segmented label="Тема" value={group} onChange={setGroup} options={PRESET_GROUPS.map((g) => ({ id: g.id, label: g.name }))} />
        <ul key={group} ref={list}>
          {PRESETS.filter((p) => p.group === group).map((p) => (
            <Question key={p.id} p={p} v={previews?.[p.id]} />
          ))}
        </ul>
      </div>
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
      <Rise>
        {INDICATORS.length} {plural(INDICATORS.length, 'показатель', 'показателя', 'показателей')} в каталоге
      </Rise>
      <p className="lead">
        У каждого есть формула, условия применения и литература. Чего нет, можно собрать самому в режиме «Своя формула».{' '}
        <a href="#/m">Описания методов</a>
      </p>
      <div className="all">
        {CATALOG_GROUPS.map((g) => (
          <details key={g.id} name="catalog">
            <summary>
              <span>
                <b>{g.name}</b>
                <small>{g.what}</small>
              </span>
              <Icon name="down" size={20} className="turn" />
            </summary>
            <ul>
              {INDICATORS.filter((i) => i.group === g.id).map((i) => (
                <li key={i.id}>
                  <a href={`#/k/i/${i.id}`} title={i.short}>
                    {i.name}
                  </a>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </section>
  );
}

/** Доверие одной фразой: чьи данные, насколько свежие и где таблица целиком. */
function Origins() {
  const sources = useSources();
  const last = Object.values(sources ?? {}).map((s) => s.released).filter(Boolean).sort().at(-1);
  return (
    <section className="wrap part-big">
      <Rise>Откуда данные</Rise>
      <p className="lead">
        CEPII, ООН (Comtrade), Всемирный банк, Банк России и EIA. {last && `Последнее обновление вышло ${day(last)}. `}
        <a href="#/data">Все источники и версии</a>
      </p>
      <p className="lead">
        Расчёты сверены с исходными файлами и чужими публикациями. <a href="#/check">Таблица сверки</a>
      </p>
      <p className="start-end">
        <a className="btn btn-line" href="#/k">
          Открыть конструктор
          <Icon name="right" size={18} />
        </a>
      </p>
    </section>
  );
}
