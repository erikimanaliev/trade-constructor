import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { calm } from './hooks';

/** Адреса после решётки: сайт работает из любой папки и без настройки сервера. */
export type Page = 'start' | 'k' | 'm' | 'data' | 'check' | 'about';

export interface Route {
  page: Page;
  /** Остаток адреса: код расчёта или показатель */
  rest: string;
}

const PAGES: Record<string, Page> = { '': 'start', k: 'k', m: 'm', data: 'data', check: 'check', about: 'about' };

function read(): Route {
  const [head = '', ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  return { page: PAGES[head] ?? 'start', rest: rest.join('/') };
}

let now = read();
const subs = new Set<() => void>();

window.addEventListener('hashchange', () => {
  const next = read();
  const jump = next.page !== now.page || (next.page === 'm' && next.rest !== now.rest);
  const apply = () => {
    now = next;
    subs.forEach((f) => f());
    if (jump) scrollTo(0, 0);
  };
  if (jump && 'startViewTransition' in document && !calm()) document.startViewTransition(() => flushSync(apply));
  else apply();
});

export const useRoute = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => now,
  );

export const go = (hash: string) => {
  location.hash = hash;
};

/** Меняет адрес без перехода: рецепт в адресной строке всегда свежий, а «назад» не застревает на каждой правке. */
export function rewrite(hash: string) {
  history.replaceState(null, '', hash);
  now = read();
}
