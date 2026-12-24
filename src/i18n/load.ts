import { use, type Lang } from './t';

const KEY = 'lang';

/** ?lang=en в адресе главнее сохранённого выбора. Без выбора сайт русский. */
export function choose(): Lang {
  const asked = new URLSearchParams(location.search).get('lang');
  if (asked === 'en' || asked === 'ru') return asked;
  try {
    return localStorage.getItem(KEY) === 'en' ? 'en' : 'ru';
  } catch {
    return 'ru';
  }
}

/** Словарь нужен до первого обращения к коду сайта. Русскому сайту он не нужен и не загружается. */
export async function load(l: Lang) {
  if (l === 'ru') return use('ru');
  const [text, data, names] = await Promise.all([import('./en.json'), import('./data.en.json'), import('./names.en.json')]);
  use('en', { ...(data.default as Record<string, string>), ...(text.default as Record<string, string>) }, names.default as Record<string, string>);
}

/** Смена языка перезагружает страницу: расчёт записан в адресе и откроется тот же. */
export function change(l: Lang, hash = location.hash) {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    // Память браузера закрыта: язык останется в адресе
  }
  const url = new URL(location.href);
  url.hash = hash;
  if (l === 'en') url.searchParams.set('lang', 'en');
  else url.searchParams.delete('lang');
  // Одна только решётка в адресе страницу не перезагружает
  history.replaceState(null, '', url.href);
  location.reload();
}
