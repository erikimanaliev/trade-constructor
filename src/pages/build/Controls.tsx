import type { Control, Indicator } from '@/engine/catalog/types';
import { fmt } from '@/engine/format';
import type { Params } from '@/engine/recipe';
import { GROUPS, productLabel } from '@/engine/refs';
import { Countries } from '@/ui/pick/Countries';
import { List } from '@/ui/pick/List';
import { NumberPick } from '@/ui/pick/Number';
import { Partners } from '@/ui/pick/Partners';
import { Products } from '@/ui/pick/Products';
import { Years } from '@/ui/pick/Years';
import { Setting } from '@/ui/Setting';
import { BY, countriesWord, countryWord, FLOWS, LEVELS, yearsWord } from '@/ui/words';

const big = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1);

export function partnersText(only: string[] = [], except: string[] = []): string {
  const parts = [only.length || !except.length ? countriesWord(only, 'n', 'все') : '', except.length ? `${only.length ? '' : 'все, '}кроме ${countriesWord(except, 'g')}` : ''];
  return big(parts.filter(Boolean).join(', '));
}

export function goodsText(only: string[] = [], except: string[] = []): string {
  const name = (t: string) => (t.startsWith('b:') ? productLabel(t) : `${t} ${productLabel(t)}`);
  const some = (l: string[]) => `${name(l[0])}${l.length > 1 ? ` и ещё ${l.length - 1}` : ''}`;
  if (!only.length && !except.length) return 'Все';
  if (!only.length) return `Все, кроме: ${some(except)}`;
  return `${some(only)}${except.length ? `, кроме: ${some(except)}` : ''}`;
}

const NAMES: Partial<Record<Control['k'], string>> = { flow: 'Поток', level: 'Подробность товаров', years: 'Годы', partners: 'Партнёры', products: 'Товары' };

export const controlName = (c: Control) => ('label' in c ? c.label : c.k === 'years' && c.single ? 'Год' : NAMES[c.k]!);

/** Одна настройка показателя. Какие из них показать, решает каталог. */
export function ControlRow({ c, ind, p, set, range, mirror }: { c: Control; ind: Indicator; p: Params; set(patch: Partial<Params>, tag?: string): void; range: [number, number]; mirror: number[] }) {
  const label = controlName(c);
  switch (c.k) {
    case 'countries':
      return (
        <Setting label={label} value={big(countriesWord(p.countries, 'n', 'Не выбраны'))}>
          {(close) => <Countries value={p.countries} max={c.max} unions={c.unions} whole={c.whole} every={c.all && c.max > 1} onChange={(countries) => set({ countries })} onDone={close} />}
        </Setting>
      );
    case 'partner':
    case 'dest':
      return (
        <Setting label={label} value={big(countryWord(p[c.k] ?? ''))}>
          {(close) => <Countries value={p[c.k] ? [p[c.k]!] : []} max={1} unions={c.k === 'partner' && c.unions} world={c.k === 'partner' && c.world} only={c.k === 'partner' ? c.only : undefined} taken={p.countries.length === 1 ? p.countries : []} onChange={([v]) => set({ [c.k]: v })} onDone={close} />}
        </Setting>
      );
    case 'region':
      return (
        <Setting label={label} value={GROUPS.find((g) => g.id === p.region)?.name ?? ''}>
          {(close) => <List label={label} value={p.region} options={GROUPS.map((g) => ({ id: g.id, label: g.name }))} onPick={(region) => (set({ region }), close())} />}
        </Setting>
      );
    case 'flow':
      return (
        <Setting label={label} value={big(FLOWS[p.flow ?? c.options[0]].n)}>
          {(close) => <List label={label} value={p.flow} options={c.options.map((id) => ({ id, label: big(FLOWS[id].n), what: FLOWS[id].what }))} onPick={(flow) => (set({ flow }), close())} />}
        </Setting>
      );
    case 'by':
      return (
        <Setting label={label} value={big(BY[p.by ?? c.options[0]].n)}>
          {(close) => <List label={label} value={p.by} options={c.options.map((id) => ({ id, label: big(BY[id].n), what: BY[id].what }))} onPick={(by) => (set({ by }), close())} />}
        </Setting>
      );
    case 'level':
      return (
        <Setting label={label} value={`По ${LEVELS[p.level ?? c.options[0]].n}`}>
          {(close) => <List label={label} value={String(p.level)} options={[...c.options].sort().map((id) => ({ id: String(id), label: `По ${LEVELS[id].n}`, what: LEVELS[id].what }))} onPick={(v) => (set({ level: Number(v) as Params['level'] }), close())} />}
        </Setting>
      );
    case 'years':
      return (
        <Setting label={label} value={yearsWord(p.years)} width={380}>
          {() => <Years value={p.years} range={range} single={c.single} min={c.min} mirror={mirror} onChange={(years) => set({ years }, 'years')} />}
        </Setting>
      );
    case 'partners':
      return (
        <Setting label={label} value={partnersText(p.partners, p.exceptPartners)}>
          {(close) => <Partners only={p.partners ?? []} except={p.exceptPartners ?? []} onChange={(partners, exceptPartners) => set({ partners, exceptPartners })} onDone={close} />}
        </Setting>
      );
    case 'products':
      return (
        <Setting label={label} value={goodsText(p.products, p.exceptProducts)} width={440}>
          {(close) => <Products long={p.long} only={p.products ?? []} except={p.exceptProducts ?? []} onChange={(products, exceptProducts) => set({ products, exceptProducts })} onDone={close} />}
        </Setting>
      );
    case 'variant': {
      const now = c.options.find((o) => o.id === p.variant) ?? c.options[0];
      return (
        <Setting label={label} value={now.label}>
          {(close) => <List label={label} value={now.id} options={c.options} onPick={(variant) => (set({ variant }), close())} />}
        </Setting>
      );
    }
    default: {
      // Базовый год у длинного ряда может быть и раньше 2012
      const min = c.k === 'base' ? (c.inside ? p.years[0] : Math.min(c.min, p.years[0])) : c.min;
      const max = c.k === 'base' && c.inside ? p.years[1] : c.max;
      const chosen = p[c.k] ?? ind.defaults[c.k] ?? c.min;
      const v = c.k === 'base' && c.inside ? Math.min(Math.max(chosen, min), max) : chosen;
      return (
        <Setting label={label} value={c.min > 1900 ? String(v) : fmt(v, 2)}>
          {() => <NumberPick label={label} value={v} min={min} max={max} hint={c.hint} step={c.k === 'cut' ? 0.5 : 1} onChange={(x) => set({ [c.k]: x }, c.k)} />}
        </Setting>
      );
    }
  }
}
