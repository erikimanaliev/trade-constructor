import { useRef, useState } from 'react';
import { SERIES_BY_ID } from '@/engine/data/series';
import { capital, count, fmt } from '@/engine/format';
import { settle, withYears } from '@/engine/long';
import { named } from '@/engine/model/design';
import { DEPTH, pastOf } from '@/engine/model/dynamic';
import { FE_NAME, isPanel, METHOD, PANEL_FE, QR_FE, QR_SE, SE_NAME, tauOf, usualCluster, type PanelMethod } from '@/engine/model/estimate';
import { HOLD } from '@/engine/model/forecast';
import { checkOf, type Check } from '@/engine/model/tasks';
import { low, sameTerm, termCode, termLabel } from '@/engine/model/terms';
import type { DataKind, Variable } from '@/engine/model/types';
import { oneMonth, variable, VARS } from '@/engine/model/vars';
import type { FeKey, Method, ModelColumn, ModelSpec, Recipe, Sample, SeKind, Term, View } from '@/engine/recipe';
import { BROADS, productLabel } from '@/engine/refs';
import { PRESET } from '@/presets';
import { useBaciYears } from '@/ui/data';
import type { Live } from '@/ui/engine';
import { Icon } from '@/ui/icons';
import { Panel } from '@/ui/Panel';
import { Catalog } from '@/ui/pick/Catalog';
import { Countries } from '@/ui/pick/Countries';
import { List } from '@/ui/pick/List';
import { NumberPick } from '@/ui/pick/Number';
import { Years } from '@/ui/pick/Years';
import { Segmented } from '@/ui/Segmented';
import { Setting } from '@/ui/Setting';
import { countriesWord, yearsWord } from '@/ui/words';
import { Title } from './FormulaSteps';
import type { useRecipe } from './history';
import { ChartStep, Step, Trail } from './Steps';

type ModelRecipe = Extract<Recipe, { mode: 'model' }>;
type Event = NonNullable<ModelSpec['event']>;

const KINDS: { id: DataKind; label: string; what: string; start: string }[] = [
  { id: 'pairs', label: 'Гравитационная модель', what: 'Пары стран по годам: кто с кем торгует и почему. ВВП, расстояния, соглашения, события', start: 'gravity' },
  { id: 'panel', label: 'Панельная регрессия', what: 'До 200 стран по годам: рост, открытость, структура торговли, институты', start: 'openness-growth' },
  { id: 'series', label: 'Временные ряды', what: 'Россия по месяцам с 1997 года: экспорт, импорт, курсы, ставка, нефть и валюта расчётов', start: 'ruble-and-imports' },
];

const METHODS: Record<DataKind, Method[]> = { pairs: ['ols', 'ppml', 'iv', 're', 'fd', 'be', 'qr'], panel: ['ols', 'ppml', 'iv', 're', 'fd', 'be', 'qr', 'gmm'], series: ['ols', 'iv'] };
const METHOD_WHAT: Partial<Record<Method, string>> = {
  ols: 'Обычная линейная регрессия',
  ppml: 'Пуассоновская регрессия: видит нулевую торговлю и устойчива к разному разбросу. Стандарт для гравитации',
  re: 'Когда постоянные отличия стран не связаны с переменными. Оценивает и то, что не меняется во времени: расстояние, язык. Проверяется тестом Хаусмана, он появится под таблицей',
  fd: 'Когда важно, что меняется вслед за чем: сравнивает изменения за год. Всё постоянное у страны исчезает. Близко к МНК с эффектом страны',
  be: 'Когда важно, чем страны отличаются друг от друга в среднем за период. Изменений во времени не видит, чаще служит для сравнения',
  iv: 'Двухшаговый МНК: когда переменная сама зависит от результата. Нужен инструмент, который влияет на результат только через неё',
  qr: 'Когда средний эффект скрывает различия: считает связь отдельно для слабых и для сильных наблюдений. Редкие огромные значения показателя её не сбивают',
  gmm: 'Когда показатель зависит от своего прошлого года. Нужно много стран и мало лет. Чувствителен к настройкам, поэтому всегда смотрите тесты под таблицей',
};
const TAUS = [
  { id: '0.1', label: '0,1', what: 'Самые слабые: ниже этого уровня десятая часть наблюдений с такими же переменными' },
  { id: '0.25', label: '0,25', what: 'Ниже обычного: нижняя четверть' },
  { id: '0.5', label: '0,5', what: 'Медиана: половина выше, половина ниже' },
  { id: '0.75', label: '0,75', what: 'Выше обычного: верхняя четверть' },
  { id: '0.9', label: '0,9', what: 'Самые сильные: выше этого уровня десятая часть' },
];
const FE: Record<DataKind, { id: FeKey; what: string }[]> = {
  pairs: [
    { id: 'i', what: 'Всё, что постоянно у продавца' },
    { id: 'j', what: 'Всё, что постоянно у покупателя' },
    { id: 't', what: 'Общие для всех изменения года' },
    { id: 'it', what: 'Всё о продавце в каждом году: ВВП, цены, кризисы' },
    { id: 'jt', what: 'Всё о покупателе в каждом году' },
    { id: 'ij', what: 'Всё, что постоянно у пары: расстояние, язык, граница' },
  ],
  panel: [
    { id: 'c', what: 'Всё, что постоянно у страны: география, история' },
    { id: 't', what: 'Общие для всех изменения года' },
  ],
  series: [],
};
const CLUSTERS: Record<DataKind, FeKey[][]> = { pairs: [['ij'], ['i', 'j'], ['i'], ['j']], panel: [['c']], series: [] };
const SE_WHAT: Record<SeKind, string> = {
  classic: 'Верны, только если разброс у всех наблюдений одинаков',
  hc1: 'Поправка на то, что у крупных стран разброс другой',
  hc3: 'Осторожнее на малых выборках',
  cluster: 'Наблюдения внутри группы могут быть связаны как угодно',
  hac: 'Учитывают связь соседних месяцев',
  dk: 'Учитывают общие шоки для всех стран и связь соседних лет',
};

const big = capital;
const errorName = (method: Method, se: SeKind) => (method === 'qr' && se === 'hc1' ? QR_SE : SE_NAME[se]);
const isBase = (t: Term) => !t.ln && !t.sq && !t.d && !t.lag && !t.by;

type Task = 'reg' | Check | 'synth';
const PANEL_TASKS: { id: Task; label: string; what: string }[] = [
  { id: 'reg', label: 'Регрессия', what: 'Как показатель связан с другими сразу по многим странам' },
  { id: 'synth', label: 'Синтетический контроль', what: 'Что было бы с одной страной без события: двойник собирается из других стран' },
];
const TASKS: { id: Task; label: string; what: string }[] = [
  { id: 'reg', label: 'Регрессия', what: 'Как один ряд меняется вместе с другими' },
  { id: 'unitroot', label: 'Блуждают ли ряды', what: 'Единичный корень: Дики-Фуллер и KPSS. С этого начинают любую работу с рядами' },
  { id: 'coint', label: 'Долгосрочная связь', what: 'Коинтеграция: Энгл-Грейнджер, Йохансен и тест границ ARDL' },
  { id: 'var', label: 'Что меняется раньше', what: 'VAR: причинность по Грейнджеру и отклик на скачок другого ряда' },
  { id: 'forecast', label: 'Прогноз', what: 'На год вперёд с интервалами и с проверкой: точнее ли модель, чем повторить прошлый год' },
  { id: 'break', label: 'Переломы', what: 'Когда изменился уровень ряда или связь: sup F и Бай-Перрон' },
];

/** Преобразование словами: «ln, 1 г. назад». */
function changed(t: Term, data: DataKind): string {
  const out = [t.ln && 'ln', t.sq && 'в квадрате', t.d && 'изменение', t.lag && `${t.lag} ${data === 'series' ? 'мес.' : 'г.'} назад`, t.by && `× ${low(termLabel(data, t.by))}`].filter(Boolean);
  return out.length ? out.join(', ') : 'как есть';
}

/** Не даёт собрать то, что посчитать нельзя: при смене метода и данных лишнее исправляется само. */
export function tidy(c: ModelColumn, data: DataKind): ModelColumn {
  const out = { ...c };
  if (!METHODS[data].includes(out.method)) out.method = 'ols';
  out.fe = out.fe.filter((k) => feFor(out, data).some((f) => f.id === k));
  // Эффекты «страна-год» уже содержат эффекты страны и года
  if (out.fe.includes('it')) out.fe = out.fe.filter((k) => k !== 'i');
  if (out.fe.includes('jt')) out.fe = out.fe.filter((k) => k !== 'j');
  if (out.fe.includes('it') || out.fe.includes('jt')) out.fe = out.fe.filter((k) => k !== 't');
  const ok = errorsFor(out, data);
  if (!ok.includes(out.se)) out.se = data === 'series' ? 'hac' : data === 'panel' ? 'cluster' : 'hc1';
  if (out.se !== 'cluster') delete out.cluster;
  if (out.method === 'ppml' && out.y.ln) out.y = { ...out.y, ln: undefined };
  if (data === 'pairs' && out.method !== 'ppml' && out.y.v === 'v' && !out.y.ln) out.y = { ...out.y, ln: true };
  if (out.method !== 'qr') delete out.tau;
  if (out.method === 'gmm') {
    // Без прошлого значения показателя это уже не динамическая панель
    if (!out.x.some((t) => sameTerm(t, pastOf(out.y)))) out.x = [pastOf(out.y), ...out.x];
    out.endogenous = out.endogenous?.filter((id) => out.x.some((t) => termCode(data, t) === id && canDepend(t, out, data)));
    delete out.instruments;
  } else delete out.gmm;
  if (out.method === 'gmm') return out;
  if (out.method !== 'iv') {
    delete out.instruments;
    delete out.endogenous;
  } else {
    // Пока человек не выбрал сам: заменяем первую переменную, инструмент это её прошлое значение
    const free = out.x.filter((t) => replaceable(t, data));
    const swap = replaced(free, out, data)[0] ?? free[0];
    out.endogenous = swap ? [termCode(data, swap)] : [];
    const old = out.instruments?.filter((t) => ![out.y, ...out.x].some((o) => sameTerm(o, t)));
    out.instruments = old?.length ? old : swap ? [{ ...swap, lag: (swap.lag ?? 0) + 1 }] : [];
  }
  return out;
}

/** Эффекты, которые подходят методу: постоянные отличия стран случайные эффекты и разности учитывают сами */
const feFor = (c: ModelColumn, data: DataKind) =>
  c.method === 'gmm' ? FE[data].filter((f) => f.id === 't') : c.method === 'qr' ? FE[data].filter((f) => QR_FE[data].includes(f.id)) : isPanel(c.method) ? FE[data].filter((f) => PANEL_FE[c.method as PanelMethod].includes(f.id)) : FE[data];

/** Переменные, которые заменяют инструменты: те же, что берёт расчёт */
const replaced = (list: Term[], c: ModelColumn, data: DataKind) => named(list.map((t) => ({ name: termCode(data, t), t })), c.endogenous, data).map((x) => x.t);

/** Эффекты месяцев, тренд и события инструментами не заменяют */
const replaceable = (t: Term, data: DataKind) => !t.by && !variable(data, t.v).fixed && !['season', 'trend', 'event'].includes(t.v) && !oneMonth(t.v);

/** Какие переменные динамической панели могут сами зависеть от результата: прошлое значение показателя и так заменяется */
const canDepend = (t: Term, c: ModelColumn, data: DataKind) => replaceable(t, data) && !sameTerm({ ...t, lag: 0 }, { ...c.y, lag: 0 });

function errorsFor(c: ModelColumn, data: DataKind): SeKind[] {
  if (c.method === 'gmm') return ['cluster'];
  if (c.method === 'qr') return ['cluster', 'hc1'];
  if (data === 'series') return ['hac', 'hc1', ...(c.method === 'iv' ? [] : (['hc3'] as const)), 'classic'];
  if (c.method === 'be') return ['hc1', 'hc3', 'classic'];
  const base: SeKind[] = c.method === 'ppml' ? ['hc1', 'cluster'] : ['hc1', 'cluster', ...(c.fe.length < 2 && c.method === 'ols' ? (['hc3'] as const) : []), 'classic'];
  return data === 'panel' && c.method !== 'ppml' ? [...base, 'dk'] : base;
}

const EVENTS: Record<DataKind, Event> = {
  pairs: { year: 2022, from: ['CHN'], to: ['g:cis'], label: 'Китай в СНГ после 2022 года' },
  panel: { year: 2022, countries: ['g:cis'], label: 'СНГ после 2022 года' },
  series: { year: 2022, month: 3, label: 'После февраля 2022 года' },
};

export function ModelSteps({ recipe, change, live, onView }: { recipe: ModelRecipe; change: ReturnType<typeof useRecipe>['change']; live: Live; onView(v: Partial<View>, tag?: string): void }) {
  const { model } = recipe;
  const { data } = model;
  const baci = useBaciYears();
  const [at, setAt] = useState(model.cols.length - 1);
  const k = Math.min(at, model.cols.length - 1);
  const col = model.cols[k];
  const now = new Date().getFullYear();
  const range: [number, number] = data === 'pairs' ? [baci[0], baci[1]] : data === 'panel' ? [1991, now - 1] : [SERIES_BY_ID.get('cbr.x')!.since, now];

  const set = (patch: Partial<ModelSpec>, tag?: string) => change((r) => (r.mode === 'model' ? { ...r, model: { ...r.model, ...patch, sample: settle(patch.sample ?? r.model.sample) } } : r), tag);
  const sample = (patch: Partial<Sample>, tag?: string) => set({ sample: { ...model.sample, ...patch } }, tag);
  const setCol = (patch: Partial<ModelColumn>, tag?: string) => {
    const next = tidy({ ...col, ...patch }, data);
    const uses = [next.y, ...next.x, ...(next.instruments ?? [])].some((t) => t.v === 'event' || t.by?.v === 'event');
    set({ cols: model.cols.map((c, i) => (i === k ? next : c)), ...(uses && !model.event ? { event: EVENTS[data] } : {}) }, tag);
  };
  const names = model.event ? { event: model.event.label } : undefined;
  const usesEvent = model.cols.some((c) => c.x.some((t) => t.v === 'event' || t.by?.v === 'event'));
  const many = model.sample.years[1] > model.sample.years[0];
  const check = data === 'series' ? checkOf(model.task) : null;
  const twin = data === 'panel' && model.task === 'synth';
  const setTask = (id: Task) => {
    if (data === 'panel') {
      setAt(0);
      if (id !== 'synth') return set({ task: undefined, control: undefined, ...(usesEvent ? {} : { event: undefined }), ...(col.x.length ? {} : { cols: [{ ...col, x: [{ v: 'NY.GDP.PCAP.PP.KD', ln: true }] }] }) });
      const own = model.event?.countries;
      return set({
        task: 'synth',
        cols: [{ ...tidy({ ...col, method: 'ols', y: { v: col.y.v, ...(col.y.ln ? { ln: true } : {}) } }, data), name: undefined }],
        event: { year: model.event?.year ?? 2022, label: 'Событие', countries: own?.length === 1 && !own[0].includes(':') ? own : ['ARM'] },
        // Двойника подбирают по годам до события: чем их больше, тем лучше
        sample: { ...model.sample, years: [Math.min(1996, model.sample.years[0]), model.sample.years[1]], minPop: model.sample.minPop ?? 1 },
      });
    }
    if (id === 'reg' || id === 'synth') return set({ task: undefined, forecast: undefined, ...(col.x.length ? {} : { cols: [{ ...col, x: [{ v: 'season' }] }] }) });
    // Блуждание и долгосрочную связь ищут в уровнях, а не в изменениях
    const level = (t: Term): Term => (id === 'unitroot' || id === 'coint' || id === 'forecast' ? { v: t.v, ...(t.ln ? { ln: true } : {}) } : t);
    const c = tidy({ ...col, method: 'ols', y: level(col.y), x: col.x.filter((t) => t.v !== 'event').map(level) }, data);
    // У курсов, ставки и нефти сезонности почти нет
    set({ task: id, cols: [{ ...c, name: undefined }], event: undefined, forecast: id === 'forecast' && !/^(cbr|set)/.test(c.y.v) ? { plain: true } : undefined });
    setAt(0);
  };
  return (
    <>
      <Step name="Данные">
        <Setting label="Тип модели" value={KINDS.find((x) => x.id === data)!.label}>
          {(close) => (
            <List<DataKind>
              label="Тип модели"
              value={data}
              options={KINDS}
              onPick={(id) => {
                close();
                if (id === data) return;
                const start = PRESET.get(KINDS.find((x) => x.id === id)!.start)!.recipe;
                setAt(9);
                change({ ...start, title: undefined, preset: undefined });
              }}
            />
          )}
        </Setting>
        <Setting label="Годы" value={yearsWord(model.sample.years)} width={380}>
          {() => <Years value={model.sample.years} range={range} onChange={(years) => set({ sample: { ...withYears(model.sample, years), months: undefined } }, 'years')} />}
        </Setting>
        {data === 'pairs' && model.sample.years[1] - model.sample.years[0] >= 15 && <p className="hint">Больше 15 лет сразу: расчёт может занять минуту или две, а на телефоне может не хватить памяти.</p>}
      </Step>
      {data !== 'series' && (
        <Step name="Отбор">
          {data === 'pairs' && (
            <>
              <Setting label="Экспортёры" value={big(countriesWord(model.sample.from ?? [], 'n', 'все'))}>
                {(close) => <Countries max={60} empty="Все страны мира" value={model.sample.from ?? []} onChange={(from) => sample({ from: from.length ? from : undefined })} onDone={close} />}
              </Setting>
              <Setting label="Импортёры" value={big(countriesWord(model.sample.to ?? [], 'n', 'все'))}>
                {(close) => <Countries max={60} empty="Все страны мира" value={model.sample.to ?? []} onChange={(to) => sample({ to: to.length ? to : undefined })} onDone={close} />}
              </Setting>
              <Setting label="Товары" value={model.sample.goods?.length ? `${productLabel(model.sample.goods[0])}${model.sample.goods.length > 1 ? ` и ещё ${model.sample.goods.length - 1}` : ''}` : 'Все'}>
                {() => (
                  <Many
                    label="Группы товаров"
                    all="Все товары"
                    value={model.sample.goods ?? []}
                    options={BROADS.map((b) => ({ id: `b:${b.id}`, label: b.name }))}
                    onChange={(goods) => sample({ goods: goods.length ? goods : undefined })}
                  />
                )}
              </Setting>
            </>
          )}
          {data === 'panel' && (
            <Setting label="Страны" value={big(countriesWord(model.sample.countries ?? [], 'n', 'все'))}>
              {(close) => <Countries max={120} empty="Все страны мира" value={model.sample.countries ?? []} onChange={(countries) => sample({ countries: countries.length ? countries : undefined })} onDone={close} />}
            </Setting>
          )}
          <Setting label="Размер стран" value={model.sample.minPop ? `От ${fmt(model.sample.minPop, 1)} млн жителей` : 'Любой'}>
            {() => <NumberPick label="Не меньше стольких миллионов жителей" value={model.sample.minPop ?? 0} min={0} max={50} hint="Карликовые страны часто искажают модель: у них мало товаров и много пропусков. Обычно берут от 1 млн." onChange={(v) => sample({ minPop: v || undefined }, 'pop')} />}
          </Setting>
        </Step>
      )}
      <Step name="Модель">
        {data === 'series' && (
          <Setting label="Что делаем" value={TASKS.find((t) => t.id === (check ?? 'reg'))!.label} width={420}>
            {(close) => <List<Task> label="Что делаем с рядами" value={check ?? 'reg'} options={TASKS} onPick={(id) => (setTask(id), close())} />}
          </Setting>
        )}
        {data === 'panel' && (
          <Setting label="Что делаем" value={PANEL_TASKS.find((t) => t.id === (twin ? 'synth' : 'reg'))!.label} width={420}>
            {(close) => <List<Task> label="Что делаем с панелью" value={twin ? 'synth' : 'reg'} options={PANEL_TASKS} onPick={(id) => (setTask(id), close())} />}
          </Setting>
        )}
        {check === 'forecast' ? <ForecastRows model={model} col={col} set={set} setCol={setCol} /> : twin && model.event ? <TwinRows model={model} col={col} many={many} range={range} set={set} setCol={setCol} /> : <>
        {!check && <div className="cols">
          {model.cols.length > 1 && <Segmented size="s" label="Столбец таблицы" value={String(k)} options={model.cols.map((c, i) => ({ id: String(i), label: `(${i + 1})`, name: `Столбец ${i + 1}${c.name ? `, ${c.name}` : ''}` }))} onChange={(v) => setAt(Number(v))} />}
          {model.cols.length < 6 && (
            <button
              type="button"
              className="cols-add"
              onClick={() => {
                // Квантили сравнивают между собой, поэтому в новом столбце сразу другой
                const free = [0.1, 0.9, 0.5, 0.25, 0.75].find((t) => !model.cols.some((c) => c.method === 'qr' && tauOf(c) === t));
                set({ cols: [...model.cols, { ...col, name: undefined, ...(col.method === 'qr' && free ? { tau: free } : {}) }] });
                setAt(model.cols.length);
              }}
            >
              <Icon name="plus" size={16} />
              {model.cols.length > 1 ? 'Столбец' : 'Сравнить с другой моделью'}
            </button>
          )}
        </div>}
        <TermRow label={check ? 'Главный ряд' : 'Объясняем'} t={col.y} data={data} many={many} outcome method={col.method} onChange={(y) => setCol({ y })} names={names} />
        <div className="terms">
          <p className="terms-name">{check ? 'Другие ряды' : 'Чем объясняем'}</p>
          {col.x.map((t, i) => (
            <TermRow
              key={`${t.v}${i}`}
              t={t}
              data={data}
              many={many}
              names={names}
              onChange={(n) => setCol({ x: col.x.map((o, j) => (j === i ? n : o)), ...(col.endogenous?.includes(termCode(data, t)) ? { endogenous: [termCode(data, n)] } : {}) }, `x${i}`)}
              onTwin={(n) => setCol({ x: [...col.x.slice(0, i + 1), n, ...col.x.slice(i + 1)] })}
              onRemove={col.method === 'gmm' && sameTerm(t, pastOf(col.y)) ? undefined : col.x.length > 1 || check === 'unitroot' || check === 'break' ? () => setCol({ x: col.x.filter((_, j) => j !== i) }) : undefined}
            />
          ))}
          <AddTerm data={data} without={check ? 'event' : undefined} used={col.x} y={col.y} onAdd={(t) => setCol({ x: [...col.x, t] })} />
        </div>
        {METHODS[data].length > 1 && !check && (
          <Setting label="Метод" value={METHOD[col.method]}>
            {(close) => <List<Method> label="Метод оценки" value={col.method} options={METHODS[data].filter((id) => many || !isPanel(id)).map((id) => ({ id, label: id === 'iv' ? 'Метод инструментов (2МНК)' : METHOD[id], what: METHOD_WHAT[id] }))} onPick={(method) => (setCol({ method }), close())} />}
          </Setting>
        )}
        {col.method === 'iv' && (
          <div className="terms">
            <p className="terms-name">Инструменты</p>
            <Setting label="Что заменяем" value={replaced(col.x, col, data).map((t) => termLabel(data, t, names)).join(', ') || 'Нечего заменить'} width={420}>
              {(close) => (
                <List
                  label="Переменная, которая сама зависит от результата"
                  value={replaced(col.x, col, data).map((t) => termCode(data, t))[0] ?? ''}
                  options={col.x.filter((t) => replaceable(t, data)).map((t) => ({ id: termCode(data, t), label: termLabel(data, t, names) }))}
                  onPick={(id) => (setCol({ endogenous: [id], instruments: undefined }), close())}
                />
              )}
            </Setting>
            {col.instruments?.map((t, i) => (
              <TermRow
                key={`${t.v}${i}`}
                t={t}
                data={data}
                many={many}
                names={names}
                onChange={(n) => setCol({ instruments: col.instruments!.map((o, j) => (j === i ? n : o)) }, `z${i}`)}
                onRemove={col.instruments!.length > 1 ? () => setCol({ instruments: col.instruments!.filter((_, j) => j !== i) }) : undefined}
              />
            ))}
            <AddTerm title="Добавить инструмент" data={data} used={[...col.x, ...(col.instruments ?? [])]} y={col.y} onAdd={(t) => setCol({ instruments: [...(col.instruments ?? []), t] })} />
          </div>
        )}
        {col.method === 'qr' && (
          <Setting label="Квантиль" value={fmt(tauOf(col), 2)} width={420}>
            {(close) => <List label="Для каких наблюдений считаем" value={String(tauOf(col))} options={TAUS} onPick={(id) => (setCol({ tau: Number(id) }), close())} />}
          </Setting>
        )}
        {col.method === 'gmm' && (
          <>
            <Setting label="Вариант" value={col.gmm?.system ? 'Системный' : 'Разностный'} width={420}>
              {(close) => (
                <List
                  label="Вариант динамической панели"
                  value={col.gmm?.system ? 'sys' : 'dif'}
                  options={[
                    { id: 'dif', label: 'Разностный', what: 'Ареллано и Бонд: объясняет изменения прошлыми уровнями. Меньше условий, но слаб, когда показатель меняется медленно' },
                    { id: 'sys', label: 'Системный', what: 'Бланделл и Бонд: добавляет уравнение в уровнях. Точнее для медленных показателей, но требует, чтобы прошлые изменения не зависели от постоянных отличий стран' },
                  ]}
                  onPick={(id) => (setCol({ gmm: { ...col.gmm, system: id === 'sys' || undefined } }), close())}
                />
              )}
            </Setting>
            {col.x.some((t) => canDepend(t, col, data)) && (
              <Setting label="Зависят от результата" value={col.x.filter((t) => col.endogenous?.includes(termCode(data, t))).map((t) => termLabel(data, t, names)).join(', ') || 'Никакие'} width={420}>
                {() => (
                  <Many
                    label="Переменные, которые сами зависят от результата"
                    all="Никакие: все внешние"
                    value={col.endogenous ?? []}
                    options={col.x.filter((t) => canDepend(t, col, data)).map((t) => ({ id: termCode(data, t), label: termLabel(data, t, names), what: 'Заменить прошлыми значениями' }))}
                    onChange={(endogenous) => setCol({ endogenous })}
                  />
                )}
              </Setting>
            )}
            <Setting label="Инструменты" value={`Уровни 2–${(col.gmm?.depth ?? DEPTH) + 1} лет назад`} width={420}>
              {() => (
                <>
                  <NumberPick label="Сколько прошлых лет брать" value={col.gmm?.depth ?? DEPTH} min={1} max={8} hint="Чем больше прошлых лет, тем больше инструментов. Когда их больше, чем стран, тесты перестают замечать ошибки." onChange={(depth) => setCol({ gmm: { ...col.gmm, depth } }, 'depth')} />
                  <Toggle on={!!col.gmm?.wide} label="Свой инструмент на каждый год" what="Как в первых статьях об этом методе. Инструментов становится в разы больше, поэтому обычно выключено" onChange={(wide) => setCol({ gmm: { ...col.gmm, wide: wide || undefined } })} />
                </>
              )}
            </Setting>
          </>
        )}
        {feFor(col, data).length > 0 && (
          <Setting label="Эффекты" title="Фиксированные эффекты" value={col.fe.length ? big(col.fe.map((f) => FE_NAME[data][f]).join(', ')) : 'Без них'} width={420}>
            {() => (
              <Many
                label="Фиксированные эффекты"
                all="Без эффектов"
                value={col.fe}
                options={feFor(col, data).filter((f) => many || !['it', 'jt', 'ij', 't'].includes(f.id)).map((f) => ({ id: f.id, label: big(FE_NAME[data][f.id]!), what: f.what }))}
                onChange={(fe) => setCol({ fe: fe as FeKey[] })}
              />
            )}
          </Setting>
        )}
        {(!check || check === 'break') && col.method !== 'gmm' && <Setting label="Ошибки" title="Стандартные ошибки" value={col.se === 'cluster' ? `Группы: ${(col.cluster ?? usualCluster(data, model.sample.years)).map((c) => FE_NAME[data][c]).join(' и ')}` : big(errorName(col.method, col.se))} width={420}>
          {(close) => (
            <List
              label="Стандартные ошибки"
              value={col.se === 'cluster' ? `cluster:${(col.cluster ?? usualCluster(data, model.sample.years)).join('+')}` : col.se}
              options={errorsFor(col, data).flatMap((id) =>
                id === 'cluster'
                  ? CLUSTERS[data].filter((c) => many || !c.includes('ij')).map((c) => ({ id: `cluster:${c.join('+')}`, label: `Группы: ${c.map((x) => FE_NAME[data][x]).join(' и ')}`, what: SE_WHAT.cluster }))
                  : [{ id: id as string, label: big(errorName(col.method, id)), what: SE_WHAT[id] }],
              )}
              onPick={(id) => {
                const [se, by] = id.split(':');
                setCol({ se: se as SeKind, cluster: by ? (by.split('+') as FeKey[]) : undefined });
                close();
              }}
            />
          )}
        </Setting>}
        {usesEvent && model.event && <EventRow data={data} e={model.event} range={range} onChange={(event, tag) => set({ event }, tag)} />}
        {model.cols.length > 1 && (
          <button
            type="button"
            className="block-off"
            onClick={() => {
              set({ cols: model.cols.filter((_, i) => i !== k) });
              setAt(Math.max(0, k - 1));
            }}
          >
            <Icon name="trash" size={18} />
            Убрать столбец ({k + 1})
          </button>
        )}
        </>}
      </Step>
      <ChartStep recipe={recipe} out={live.error ? null : live.out} onView={onView}>
        {data === 'pairs' && (
          <Setting label="Факт против модели" value={big(countriesWord(model.focus ?? [], 'n', 'СНГ и Китай'))}>
            {(close) => <Countries max={20} empty="СНГ и Китай" value={model.focus ?? []} onChange={(focus) => set({ focus: focus.length ? focus : undefined })} onDone={close} />}
          </Setting>
        )}
        <Title recipe={recipe} change={change} />
      </ChartStep>
      <Trail out={live.error ? null : live.out} />
      {!check && !twin && <p className="setup-more">Каждый столбец таблицы это отдельная модель по тем же странам и годам. Меняйте в них по одному условию и смотрите, держится ли вывод. Если у переменных свои пропуски, наблюдения в столбцах будут разными.</p>}
    </>
  );
}

/** Несколько вариантов сразу: эффекты, группы товаров. */
function Many({ value, options, onChange, label, all }: { value: string[]; options: { id: string; label: string; what?: string }[]; onChange(v: string[]): void; label: string; all: string }) {
  return (
    <div className="list" role="listbox" aria-label={label} aria-multiselectable="true">
      <button type="button" role="option" className="row" aria-selected={!value.length} onClick={() => onChange([])}>
        <span className="row-text">
          <span>{all}</span>
        </span>
        <Icon name="check" className="row-check" />
      </button>
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button key={o.id} type="button" role="option" className="row" aria-selected={on} onClick={() => onChange(on ? value.filter((v) => v !== o.id) : [...value, o.id])}>
            <span className="row-text">
              <span>{o.label}</span>
              {o.what && <small>{o.what}</small>}
            </span>
            <Icon name="check" className="row-check" />
          </button>
        );
      })}
    </div>
  );
}

function Toggle({ on, label, what, onChange }: { on: boolean; label: string; what: string; onChange(v: boolean): void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="row toggle" onClick={() => onChange(!on)}>
      <span className="row-text">
        <span>{label}</span>
        <small>{what}</small>
      </span>
      <i aria-hidden="true" />
    </button>
  );
}

const entry = (v: Variable) => ({ id: v.id, label: v.label, what: v.what, group: v.group, more: v.code });

/** Одна переменная: что это и в каком виде входит в модель. */
function TermRow({
  label,
  t,
  data,
  many,
  outcome,
  method,
  names,
  onChange,
  onTwin,
  onRemove,
}: {
  label?: string;
  t: Term;
  data: DataKind;
  many: boolean;
  outcome?: boolean;
  method?: Method;
  names?: Record<string, string>;
  onChange(t: Term): void;
  onTwin?: (t: Term) => void;
  onRemove?: () => void;
}) {
  const v = variable(data, t.v);
  const [swap, setSwap] = useState(false);
  const step = data === 'series' ? 'месяц' : 'год';
  const time = !v.fixed && (many || data !== 'pairs') && !['season', 'trend', 'event'].includes(t.v) && !oneMonth(t.v);
  const list = VARS[data].filter((x) => (outcome ? x.outcome : x.id !== 'v' || data !== 'pairs'));
  const clean = (o: Term): Term => Object.fromEntries(Object.entries(o).filter(([, x]) => x)) as unknown as Term;
  return (
    <Setting label={label ?? names?.[t.v] ?? v.label} value={label ? termLabel(data, t, names) : isBase(t) && (v.dummy || !v.log) ? '' : changed(t, data)} title={names?.[t.v] ?? v.label} width={420}>
      {(close) =>
        swap ? (
          <Catalog
            now={t.v}
            label="Переменные"
            hint="Например: ВВП, расстояние, курс"
            items={list.map(entry)}
            onPick={(id) => {
              const n = variable(data, id);
              onChange(id === 'month' ? { v: MONTH } : n.log && method !== 'ppml' ? { v: id, ln: true } : { v: id });
              setSwap(false);
              close();
            }}
          />
        ) : (
          <div className="term">
            <p className="hint">{v.what}</p>
            {oneMonth(t.v) && (
              <input className="field" type="month" min="1997-01" pattern="\d{4}-\d{2}" placeholder="2022-03" aria-label="Месяц, который учитываем отдельно" defaultValue={oneMonth(t.v)} onChange={(e) => oneMonth(`month.${e.target.value}`) && onChange({ v: `month.${e.target.value}` })} />
            )}
            {list.length > 1 && (
              <button type="button" className="btn btn-soft btn-small" onClick={() => setSwap(true)}>
                Заменить переменную
              </button>
            )}
            {!v.dummy && v.log && t.v !== 'season' && !(outcome && method === 'ppml') && !(outcome && data === 'pairs') && (
              <Toggle on={!!t.ln} label="Логарифм" what="Коэффициент читается в процентах, крупные страны не перетягивают результат" onChange={(ln) => onChange(clean({ ...t, ln }))} />
            )}
            {time && <Toggle on={!!t.d} label={`Изменение за ${step}`} what="Убирает общий рост рядов, из-за которого связь кажется сильнее" onChange={(d) => onChange(clean({ ...t, d }))} />}
            {time && !outcome && (
              <div className="term-lag">
                <span>{data === 'series' ? 'Сдвиг назад, месяцев' : 'Сдвиг назад, лет'}</span>
                <span className="term-step">
                  <button type="button" className="round" aria-label="Меньше" disabled={!t.lag} onClick={() => onChange(clean({ ...t, lag: (t.lag ?? 0) - 1 }))}>
                    <Icon name="minus" />
                  </button>
                  <output>{t.lag ?? 0}</output>
                  <button type="button" className="round" aria-label="Больше" disabled={(t.lag ?? 0) >= (data === 'series' ? 12 : 5)} onClick={() => onChange(clean({ ...t, lag: (t.lag ?? 0) + 1 }))}>
                    <Icon name="plus" />
                  </button>
                </span>
              </div>
            )}
            {onTwin && !v.dummy && !t.sq && !['season', 'trend'].includes(t.v) && (
              <button type="button" className="btn btn-soft btn-small" onClick={() => (onTwin(clean({ ...t, sq: true })), close())}>
                Добавить квадрат
              </button>
            )}
            {onRemove && (
              <button type="button" className="block-off" onClick={() => (close(), onRemove())}>
                <Icon name="trash" size={18} />
                Убрать из модели
              </button>
            )}
          </div>
        )
      }
    </Setting>
  );
}

function AddTerm({ title = 'Добавить переменную', without, data, used, y, onAdd }: { title?: string; without?: string; data: DataKind; used: Term[]; y: Term; onAdd(t: Term): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const start = (id: string): Term => (id === 'month' ? { v: MONTH } : variable(data, id).log ? { v: id, ln: true } : { v: id });
  return (
    <>
      <button ref={ref} type="button" className="add" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="plus" />
        {title}
      </button>
      <Panel open={open} onClose={() => setOpen(false)} anchor={ref} title="Переменная" width={440}>
        <Catalog
          now={used.map((t) => t.v)}
          label="Переменные"
          hint="Например: ВВП, расстояние, курс"
          items={VARS[data].filter((v) => (v.id !== 'v' || data !== 'pairs') && v.id !== without).map((v) => ({ ...entry(v), off: used.some((t) => sameTerm(t, start(v.id))) ? 'Уже в модели' : v.id === y.v ? 'Её мы объясняем' : undefined }))}
          onPick={(id) => {
            setOpen(false);
            onAdd(start(id));
          }}
        />
      </Panel>
    </>
  );
}

/** С этого месяца начинает выбор, когда добавляют «Отдельный месяц» */
const MONTH = 'month.2022-03';
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

/** Событие: когда началось и кого коснулось. */
/** Синтетический контроль: у какой страны, с какого года и кого не брать в сравнение. */
function TwinRows({ model, col, many, range, set, setCol }: { model: ModelSpec; col: ModelColumn; many: boolean; range: [number, number]; set(p: Partial<ModelSpec>, tag?: string): void; setCol(p: Partial<ModelColumn>): void }) {
  const e = model.event!;
  const c = model.control;
  return (
    <>
      <TermRow label="Показатель" t={col.y} data="panel" many={many} outcome method="ols" onChange={(y) => setCol({ y })} />
      <Setting label="Страна" title="Страна с событием" value={countriesWord(e.countries ?? [], 'n', 'не выбрана')}>
        {(close) => <Countries max={1} value={e.countries ?? []} onChange={(countries) => set({ event: { ...e, countries } })} onDone={close} />}
      </Setting>
      <Setting label="Событие с года" value={String(e.year)} width={380}>
        {() => <Years single value={[e.year, e.year]} range={range} onChange={([year]) => set({ event: { ...e, year } }, 'event')} />}
      </Setting>
      <Setting label="Не сравнивать с" title="Страны, которых событие тоже коснулось" value={big(countriesWord(c?.without ?? [], 'n', 'сравнивать со всеми'))}>
        {(close) => <Countries max={60} empty="Сравнивать со всеми" value={c?.without ?? []} onChange={(without) => set({ control: { ...c, without: without.length ? without : undefined } })} onDone={close} />}
      </Setting>
      <Toggle on={!!c?.shift} label="Сдвиг уровня" what="Двойник повторяет движение показателя, а не его уровень. Нужен, когда страна крупнее или мельче всех остальных" onChange={(shift) => set({ control: { ...c, shift: shift || undefined } })} />
    </>
  );
}

/** Прогноз: сам ряд, сколько месяцев отложить для проверки и учитывать ли сезонность. */
function ForecastRows({ model, col, set, setCol }: { model: ModelSpec; col: ModelColumn; set(p: Partial<ModelSpec>, tag?: string): void; setCol(p: Partial<ModelColumn>): void }) {
  const c = model.forecast;
  const put = (p: NonNullable<ModelSpec['forecast']>) => {
    const next = Object.fromEntries(Object.entries({ ...c, ...p }).filter(([, v]) => v));
    set({ forecast: Object.keys(next).length ? next : undefined });
  };
  return (
    <>
      <TermRow label="Ряд" t={col.y} data="series" many outcome method="ols" onChange={(y) => setCol({ y })} />
      <Setting label="Проверяем на" title="На скольких последних месяцах проверить прогноз" value={count(c?.hold ?? HOLD, 'месяце', 'месяцах', 'месяцах')}>
        {(close) => <List label="Последние месяцы для проверки" value={String(c?.hold ?? HOLD)} options={[24, 36, 48].map((n) => ({ id: String(n), label: count(n, 'месяц', 'месяца', 'месяцев') }))} onPick={(n) => (put({ hold: Number(n) === HOLD ? undefined : Number(n) }), close())} />}
      </Setting>
      <Toggle on={!c?.plain} label="Сезонность" what="Учитывать, что одни и те же месяцы похожи из года в год. Для курсов и нефти лучше выключить" onChange={(on) => put({ plain: !on || undefined })} />
    </>
  );
}

function EventRow({ data, e, range, onChange }: { data: DataKind; e: Event; range: [number, number]; onChange(e: Event, tag?: string): void }) {
  return (
    <div className="terms">
      <p className="terms-name">Событие</p>
      <Setting label="С какого года" value={String(e.year)} width={380}>
        {() => <Years single value={[e.year, e.year]} range={range} onChange={([year]) => onChange({ ...e, year }, 'event')} />}
      </Setting>
      {data === 'series' && (
        <Setting label="С месяца" value={MONTHS[(e.month ?? 1) - 1]}>
          {(close) => <List label="Месяц" value={String(e.month ?? 1)} options={MONTHS.map((label, i) => ({ id: String(i + 1), label }))} onPick={(m) => (onChange({ ...e, month: Number(m) }), close())} />}
        </Setting>
      )}
      {data === 'pairs' && (
        <>
          <Setting label="Экспортёры" value={big(countriesWord(e.from ?? [], 'n', 'все'))}>
            {(close) => <Countries max={40} empty="Все страны" value={e.from ?? []} onChange={(from) => onChange({ ...e, from: from.length ? from : undefined })} onDone={close} />}
          </Setting>
          <Setting label="Импортёры" value={big(countriesWord(e.to ?? [], 'n', 'все'))}>
            {(close) => <Countries max={40} empty="Все страны" value={e.to ?? []} onChange={(to) => onChange({ ...e, to: to.length ? to : undefined })} onDone={close} />}
          </Setting>
        </>
      )}
      {data === 'panel' && (
        <Setting label="Каких стран коснулось" value={big(countriesWord(e.countries ?? [], 'n', 'всех'))}>
          {(close) => <Countries max={60} empty="Все страны" value={e.countries ?? []} onChange={(countries) => onChange({ ...e, countries: countries.length ? countries : undefined })} onDone={close} />}
        </Setting>
      )}
      <Setting label="Как назвать" value={e.label}>
        {(close) => (
          <form className="picker" onSubmit={(x) => (x.preventDefault(), close())}>
            <input data-focus className="field" type="text" maxLength={80} value={e.label} aria-label="Название события" enterKeyHint="done" onChange={(x) => onChange({ ...e, label: x.target.value }, 'label')} />
          </form>
        )}
      </Setting>
    </div>
  );
}
