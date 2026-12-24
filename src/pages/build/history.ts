import { useCallback, useEffect, useRef, useState } from 'react';
import type { Recipe } from '@/engine/recipe';
import { rewrite } from '@/ui/router';
import { addressOf, readAddress } from './address';

interface State {
  list: Recipe[];
  i: number;
  broken: boolean;
}

const DEPTH = 60;

/** Рецепт с историей правок. Каждая правка сразу попадает в адрес страницы, поэтому ссылка всегда свежая. */
export function useRecipe(rest: string) {
  const [s, set] = useState<State>(() => {
    const a = readAddress(rest);
    return { list: [a.recipe], i: 0, broken: !!a.broken };
  });
  const mine = useRef(rest);
  const last = useRef({ tag: '', t: 0 });
  const recipe = s.list[s.i];

  // Адрес поменяли снаружи: открыли другой пресет или чужую ссылку
  useEffect(() => {
    if (rest === mine.current) return;
    mine.current = rest;
    const a = readAddress(rest);
    set({ list: [a.recipe], i: 0, broken: !!a.broken });
  }, [rest]);

  const put = useCallback((r: Recipe) => {
    const hash = addressOf(r);
    mine.current = hash.slice(4);
    rewrite(hash);
  }, []);

  /** tag: правки с одной меткой подряд (ползунок, набор текста) складываются в один шаг истории */
  const change = useCallback(
    (next: Recipe | ((r: Recipe) => Recipe), tag = '') => {
      const now = performance.now();
      const merge = tag !== '' && tag === last.current.tag && now - last.current.t < 1200;
      last.current = { tag, t: now };
      set((s) => {
        const r = typeof next === 'function' ? next(s.list[s.i]) : next;
        const list = [...s.list.slice(0, merge && s.i > 0 ? s.i : s.i + 1).slice(-DEPTH), r];
        return { list, i: list.length - 1, broken: false };
      });
    },
    [],
  );
  const step = useCallback((d: 1 | -1) => {
    last.current = { tag: '', t: 0 };
    set((s) => ({ ...s, i: Math.max(0, Math.min(s.list.length - 1, s.i + d)) }));
  }, []);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    if (s.list.length > 1) put(recipe);
  }, [recipe, put, s.list.length]);

  return { recipe, change, undo: () => step(-1), redo: () => step(1), canUndo: s.i > 0, canRedo: s.i < s.list.length - 1, broken: s.broken };
}
