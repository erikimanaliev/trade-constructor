import { told } from '@/i18n/data';
import { useRef, useState, type ReactNode } from 'react';
import type { MacroInfo } from '@/engine/data/macro';
import { SERIES } from '@/engine/data/series';
import { capital } from '@/engine/format';
import type { Block, ReportedBlock, TradeBlock } from '@/engine/recipe';
import { FOCUS } from '@/engine/refs';
import { describeBlock } from '@/engine/say';
import { Icon, type IconName } from '@/ui/icons';
import { Panel } from '@/ui/Panel';
import { Catalog } from '@/ui/pick/Catalog';
import { Countries } from '@/ui/pick/Countries';
import { List } from '@/ui/pick/List';
import { Partners } from '@/ui/pick/Partners';
import { Products } from '@/ui/pick/Products';
import { Segmented } from '@/ui/Segmented';
import { Setting } from '@/ui/Setting';
import { BY, countryWord, FLOWS, LEVELS } from '@/ui/words';
import type { Fault } from '@/ui/engine';
import { goodsText, partnersText } from './Controls';
import { FormulaInput } from './FormulaInput';

export type MacroIndex = Record<string, MacroInfo>;
type Kind = Block['kind'];

const KINDS: { id: Kind; label: string; what: string; icon: IconName }[] = [
  { id: 'trade', label: 'Торговля товарами', what: 'Экспорт, импорт, оборот или сальдо: любые страны, партнёры и товары, BACI', icon: 'layers' },
  { id: 'macro', label: 'Показатель страны', what: 'ВВП, население, инфляция, пошлины и другие, Всемирный банк', icon: 'bar' },
  { id: 'series', label: 'Месячный ряд', what: 'Экспорт и импорт России, курсы, ставка, валюта расчётов, нефть', icon: 'line' },
  { id: 'reported', label: 'Отчёт самой страны', what: 'Что страна сообщила в ООН, есть свежие месяцы, Comtrade', icon: 'file' },
  { id: 'calc', label: 'Промежуточная формула', what: 'Дать букву части расчёта и ссылаться на неё дальше', icon: 'func' },
];

/** Новый блок с понятными настройками: их останется поправить. */
export function fresh(kind: Kind, id: string, first = '1'): Block {
  switch (kind) {
    case 'trade':
      return { id, kind, who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 2 };
    case 'macro':
      return { id, kind, who: 'this', code: 'NY.GDP.MKTP.CD' };
    case 'series':
      return { id, kind, code: 'fx.USD' };
    case 'reported':
      return { id, kind, who: 'this', flow: 'm', partner: 'world', products: [], by: 'total', freq: 'year' };
    case 'calc':
      return { id, kind, expr: first };
  }
}

export function AddBlock({ onAdd }: { onAdd(kind: Kind): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={ref} type="button" className="add" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="plus" />
        Добавить данные
      </button>
      <Panel open={open} onClose={() => setOpen(false)} anchor={ref} title="Что добавить" width={400}>
        <List<Kind>
          label="Что добавить"
          options={KINDS}
          onPick={(k) => {
            setOpen(false);
            onAdd(k);
          }}
        />
      </Panel>
    </>
  );
}

const big = capital;
/** Туркменистан в ООН не отчитывается */
const REPORTED = FOCUS.filter((c) => c !== 'TKM');

/** Чьи данные: страна из шага «Отбор», весь мир или одна определённая. */
function Who({ value, onChange, onDone, world = true, only }: { value: string; onChange(v: string): void; onDone(): void; world?: boolean; only?: string[] }) {
  const [mode, setMode] = useState(value === 'this' || value === 'world' ? value : 'one');
  const options = [
    { id: 'this', label: 'Из отбора' },
    ...(world ? [{ id: 'world', label: 'Весь мир' }] : []),
    { id: 'one', label: 'Одна страна' },
  ];
  return (
    <div className="picker">
      <Segmented
        fill
        size="s"
        label="Чьи данные"
        value={mode}
        options={options}
        onChange={(m) => {
          setMode(m);
          if (m !== 'one') onChange(m);
        }}
      />
      {mode === 'this' && <p className="list-none">Формула посчитается отдельно для каждой страны из шага «Отбор».</p>}
      {mode === 'world' && <p className="list-none">Весь мир одной суммой, одинаковой для всех стран отбора.</p>}
      {mode === 'one' && <Countries max={1} unions={!only} only={only} value={value === 'this' || value === 'world' ? [] : [value]} onChange={([v]) => onChange(v)} onDone={onDone} />}
    </div>
  );
}

const whoText = (who: string) => (who === 'this' ? 'Из отбора' : big(countryWord(who)));

function TradeRows({ b, long, set }: { b: TradeBlock; long?: boolean; set(p: Partial<TradeBlock>): void }) {
  const mutual = b.who !== 'this';
  return (
    <>
      <Setting label="Чья торговля" value={whoText(b.who)}>
        {(close) => <Who value={b.who} onChange={(who) => set({ who, ...(who === 'this' ? { partners: b.partners.filter((p) => p !== 'this') } : {}) })} onDone={close} />}
      </Setting>
      <Setting label="Поток" value={big(FLOWS[b.flow].n)}>
        {(close) => <List label="Поток" value={b.flow} options={(['x', 'm', 'turnover', 'balance'] as const).map((id) => ({ id, label: big(FLOWS[id].n), what: FLOWS[id].what }))} onPick={(flow) => (set({ flow }), close())} />}
      </Setting>
      <Setting label="Партнёры" value={b.partners.includes('this') ? 'Страна из отбора' : partnersText(b.partners, b.exceptPartners)}>
        {(close) => (
          <>
            {mutual && (
              <button type="button" className="row row-top" aria-pressed={b.partners.includes('this')} onClick={() => (set({ partners: b.partners.includes('this') ? [] : ['this'], exceptPartners: [] }), close())}>
                <span className="row-text">
                  <span>Страна из шага «Отбор»</span>
                  <small>Торговля именно с той страной, для которой считаем</small>
                </span>
              </button>
            )}
            <Partners only={b.partners.filter((p) => p !== 'this')} except={b.exceptPartners} onChange={(partners, exceptPartners) => set({ partners, exceptPartners })} onDone={close} />
          </>
        )}
      </Setting>
      <Setting label="Товары" value={goodsText(b.products, b.exceptProducts)} width={440}>
        {(close) => <Products long={long} only={b.products} except={b.exceptProducts} onChange={(products, exceptProducts) => set({ products, exceptProducts })} onDone={close} />}
      </Setting>
      <Setting label="Разбивка" value={big(BY[b.by].n)}>
        {(close) => <List label="Разбивка" value={b.by} options={(['total', 'partner', 'product'] as const).map((id) => ({ id, label: big(BY[id].n), what: BY[id].what }))} onPick={(by) => (set({ by }), close())} />}
      </Setting>
      {b.by === 'product' && (
        <Setting label="Подробность" value={`По ${LEVELS[b.level].n}`}>
          {(close) => <List label="Подробность" value={String(b.level)} options={([2, 4, 6] as const).map((id) => ({ id: String(id), label: `По ${LEVELS[id].n}`, what: LEVELS[id].what }))} onPick={(v) => (set({ level: Number(v) as TradeBlock['level'] }), close())} />}
        </Setting>
      )}
      <Setting label="Измерять" value={b.weight ? 'В тоннах' : b.weighed ? 'В долларах, где известен вес' : 'В долларах'}>
        {(close) => (
          <List
            label="Измерять"
            value={b.weight ? 't' : b.weighed ? 'w' : 'usd'}
            options={[
              { id: 'usd', label: 'В долларах', what: 'Стоимость всех поставок' },
              { id: 't', label: 'В тоннах', what: 'Вес. Есть для СНГ и Китая, у части поставок вес не сообщили' },
              { id: 'w', label: 'В долларах, где известен вес', what: 'Чтобы посчитать цену: такую стоимость делят на тонны' },
            ]}
            onPick={(v) => (set({ weight: v === 't' || undefined, weighed: v === 'w' || undefined }), close())}
          />
        )}
      </Setting>
    </>
  );
}

function ReportedRows({ b, set }: { b: ReportedBlock; set(p: Partial<ReportedBlock>): void }) {
  return (
    <>
      <Setting label="Чей отчёт" value={whoText(b.who)}>
        {(close) => <Who world={false} only={REPORTED} value={b.who} onChange={(who) => set({ who })} onDone={close} />}
      </Setting>
      <Setting label="Поток" value={big(FLOWS[b.flow].n)}>
        {(close) => <List label="Поток" value={b.flow} options={(['x', 'm'] as const).map((id) => ({ id, label: big(FLOWS[id].n), what: FLOWS[id].what }))} onPick={(flow) => (set({ flow }), close())} />}
      </Setting>
      <Setting label="Партнёр" value={b.partner === 'world' ? 'Весь мир' : whoText(b.partner)}>
        {(close) => <Who value={b.partner} onChange={(partner) => set({ partner })} onDone={close} />}
      </Setting>
      <Setting label="Товары" value={goodsText(b.products)} width={440}>
        {(close) => <Products single={false} deepest={2} only={b.products} except={[]} onChange={(products) => set({ products })} onDone={close} />}
      </Setting>
      <Setting label="Разбивка" value={big(BY[b.by].n)}>
        {(close) => <List label="Разбивка" value={b.by} options={(['total', 'product'] as const).map((id) => ({ id, label: big(BY[id].n), what: BY[id].what }))} onPick={(by) => (set({ by }), close())} />}
      </Setting>
      <Setting label="Шаг" value={b.freq === 'month' ? 'По месяцам' : 'По годам'}>
        {(close) => (
          <List
            label="Шаг"
            value={b.freq}
            options={[
              { id: 'year', label: 'По годам', what: 'С 2012 года' },
              { id: 'month', label: 'По месяцам', what: 'С января 2021 года, у части стран' },
            ]}
            onPick={(freq) => (set({ freq }), close())}
          />
        )}
      </Setting>
    </>
  );
}

interface Props {
  b: Block;
  /** Расчёт идёт по длинному ряду: товары в кодах 1992 года */
  long?: boolean;
  macro?: MacroIndex | null;
  open: boolean;
  onOpen(): void;
  onChange(b: Block, tag?: string): void;
  onRemove?: () => void;
  /** Для промежуточной формулы: проверка и список букв, на которые можно ссылаться */
  check(s: string): Fault | null;
  fault?: Fault | null;
  others: { id: string; what: string }[];
}

/** Карточка блока: буква, что внутри, и настройки по нажатию. */
export function BlockCard({ b, long, macro, open, onOpen, onChange, onRemove, check, fault, others }: Props) {
  const set = (p: Partial<Block>, tag?: string) => onChange({ ...b, ...p } as Block, tag && `${b.id}.${tag}`);
  let rows: ReactNode = null;
  if (b.kind === 'trade') rows = <TradeRows b={b} long={long} set={set} />;
  else if (b.kind === 'reported') rows = <ReportedRows b={b} set={set} />;
  else if (b.kind === 'macro')
    rows = (
      <>
        <Setting label="Показатель" value={macro?.[b.code]?.name ?? b.code} width={440}>
          {(close) => (
            <Catalog
              now={b.code}
              label="Показатели Всемирного банка"
              hint="Например: ВВП, инфляция, пошлина"
              items={Object.entries(macro ?? {}).map(([id, i]) => ({ id, label: i.name, what: `${told(i.unit)}, ${i.from}–${i.to}`, group: i.group, more: id }))}
              onPick={(code) => (set({ code }), close())}
            />
          )}
        </Setting>
        <Setting label="Чей показатель" value={whoText(b.who)}>
          {(close) => <Who value={b.who} onChange={(who) => set({ who })} onDone={close} />}
        </Setting>
      </>
    );
  else if (b.kind === 'series')
    rows = (
      <Setting label="Ряд" value={SERIES.find((s) => s.id === b.code)?.label ?? b.code} width={440}>
        {(close) => <Catalog now={b.code} label="Месячные ряды" hint="Например: курс, импорт, нефть" items={SERIES} onPick={(code) => (set({ code }), close())} />}
      </Setting>
    );
  else
    rows = (
      <div className="block-calc">
        <label>
          <span>Что это</span>
          <input type="text" value={b.name ?? ''} maxLength={80} placeholder="Например: доля России" onChange={(e) => set({ name: e.target.value || undefined }, 'name')} />
        </label>
        <FormulaInput label={`Формула ${b.id}`} value={b.expr} onChange={(expr) => set({ expr }, 'expr')} check={check} fault={fault} blocks={others} />
      </div>
    );
  return (
    <div className="block" data-open={open || undefined}>
      <button type="button" className="block-head" aria-expanded={open} onClick={onOpen}>
        <span className="block-id">{b.id}</span>
        <span className="block-what">{big(describeBlock(b, undefined, macro ?? undefined))}</span>
        <Icon name="down" size={16} className="turn" />
      </button>
      {open && (
        <div className="block-body">
          {rows}
          {onRemove && (
            <button type="button" className="block-off" onClick={onRemove}>
              <Icon name="trash" size={18} />
              Убрать блок {b.id}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
