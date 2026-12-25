import { useEffect, useMemo, useRef, useState } from 'react';
import { DATA } from '@/config';
import { INDICATOR } from '@/engine/catalog';
import { connect } from '@/engine/client';
import type { Explained } from '@/engine/lang/explain';
import type { Outcome } from '@/engine/outcome';
import type { Recipe } from '@/engine/recipe';
import type { Swap } from '@/engine/swap';

export const engine = connect(DATA);
export const indicator = (id: string) => INDICATOR.get(id);

/** Что нужно пересчитать: внешний вид и название на числа не влияют. */
export const runKey = (r: Recipe) => JSON.stringify(r.mode === 'indicator' ? [r.id, r.p] : r.mode === 'formula' ? r.sheet : r.model);

export interface Fault {
  title: string;
  text: string;
  /** Место в формуле */
  at?: number;
  len?: number;
  /** Промежуточная формула, в которой ошибка */
  block?: string;
  /** Чем заменить, чтобы расчёт получился */
  swap?: Swap[];
}

/** Ошибка понятными словами: что случилось и что сделать. */
export function fault(e: unknown): Fault {
  const x = e as { name?: string; message?: string; at?: number; len?: number; block?: string; what?: string; fix?: string; hint?: string; swap?: Swap[]; status?: number; path?: string };
  if (typeof x?.status === 'number') return { title: x.status ? 'Файл данных не загрузился' : 'Нет связи с сайтом', text: x.status ? `${x.message}. Попробуйте ещё раз; если не поможет, данные сейчас обновляются.` : 'Проверьте интернет и повторите. Уже загруженные расчёты продолжают работать.' };
  if (x?.what) return { title: x.what, text: x.fix ?? x.hint ?? '', swap: x.swap };
  return { title: 'Расчёт не получился', text: x?.message ?? String(e), at: x?.at, len: x?.len, block: x?.block };
}

export interface Live {
  out: Outcome | null;
  /** Рецепт, к которому относится out: пока считается новый, на экране ещё старый */
  of: Recipe | null;
  busy: boolean;
  progress: string;
  error: Fault | null;
  retry(): void;
}

/** Считает рецепт и держит прежний результат на экране, пока готовится новый. */
export function useOutcome(recipe: Recipe | null, delay = 0): Live {
  const [state, set] = useState<Omit<Live, 'retry'>>({ out: null, of: null, busy: !!recipe, progress: '', error: null });
  const [again, setAgain] = useState(0);
  const turn = useRef(0);
  const key = recipe ? runKey(recipe) : '';
  useEffect(() => {
    if (!recipe) return;
    const my = ++turn.current;
    const mine = () => my === turn.current;
    // Быстрые ответы не мигают: признак ожидания появляется только через 120 мс
    const slow = setTimeout(() => mine() && set((s) => ({ ...s, busy: true })), 120);
    const start = setTimeout(() => {
      engine.run(recipe, (progress) => mine() && set((s) => ({ ...s, progress }))).then(
        (out) => mine() && (clearTimeout(slow), set({ out, of: recipe, busy: false, progress: '', error: null })),
        (e) => mine() && (clearTimeout(slow), set((s) => ({ ...s, busy: false, progress: '', error: fault(e) }))),
      );
    }, delay);
    return () => {
      clearTimeout(slow);
      clearTimeout(start);
    };
    // key описывает рецепт полностью
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, again, delay]);
  // Название на числа не влияет, поэтому меняется сразу, без пересчёта
  const title = recipe && state.of && runKey(state.of) === key ? recipe.title || state.out?.auto : undefined;
  const out = useMemo(() => (state.out && title && title !== state.out.title ? { ...state.out, title } : state.out), [state.out, title]);
  return { ...state, out, retry: () => setAgain((n) => n + 1) };
}

/** Как получилось число в выбранной точке. */
export function useExplain(recipe: Recipe | null, row: string | undefined, period: string | undefined): { ex: Explained | null; busy: boolean; error: Fault | null } {
  const [state, set] = useState<{ ex: Explained | null; busy: boolean; error: Fault | null }>({ ex: null, busy: false, error: null });
  const key = recipe ? runKey(recipe) : '';
  useEffect(() => {
    if (!recipe || row === undefined || period === undefined) return set({ ex: null, busy: false, error: null });
    let live = true;
    set((s) => ({ ...s, busy: true }));
    engine.explain(recipe, row, period).then(
      (ex) => live && set({ ex, busy: false, error: null }),
      (e) => live && set({ ex: null, busy: false, error: fault(e) }),
    );
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, row, period]);
  return state;
}
