import { describe, expect, test } from 'vitest';
import { sheetNotes } from '@/engine/notes';
import type { Sheet, TradeBlock } from '@/engine/recipe';
import { runSheet } from '@/engine/sheet';
import { miniFiles, miniStore } from './helpers/mini';

const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');
const block = (id: string, e: Partial<TradeBlock> = {}): TradeBlock => ({ id, kind: 'trade', who: 'this', flow: 'x', partners: [], exceptPartners: [], products: [], exceptProducts: [], by: 'total', level: 4, ...e });
const sheet = (countries: string[], blocks: Sheet['blocks'], expr: string, extra: Partial<Sheet> = {}): Sheet => ({ countries, years: [2012, 2014], blocks, expr, ...extra });
async function notes(s: Sheet, files = miniFiles()) {
  const store = miniStore(files);
  return (await sheetNotes(store, s, await runSheet(store, s))).map((n) => ({ ...n, title: plain(n.title), text: plain(n.text) }));
}
const find = (list: Awaited<ReturnType<typeof notes>>, title: RegExp) => list.find((n) => title.test(n.title));

describe('предупреждения', () => {
  test('страна сама не отчиталась: сказано, за какие годы и откуда тогда числа', async () => {
    const n = find(await notes(sheet(['RUS'], [block('A', { flow: 'm', by: 'partner' })], 'A')), /со стороны партнёров/);
    expect(n?.level).toBe('warn');
    expect(n?.text).toMatch(/^Россия не передала в ООН данные за 2013–2014 годы к выходу этой версии BACI\./);
  });
  test('если молчит только выбранный партнёр, это тоже сказано', async () => {
    const n = find(await notes(sheet(['CHN'], [block('A', { partners: ['RUS'] })], 'A')), /одной стороны/);
    expect(n?.text).toMatch(/Россия.*2013–2014/);
  });
  test('страны, которые отчитались, предупреждения не вызывают', async () => {
    expect(find(await notes(sheet(['KGZ'], [block('A')], 'A')), /сторон/)).toBeUndefined();
  });
  test('пропуски названы поимённо с годами', async () => {
    const n = find(await notes(sheet(['RUS'], [block('A', { flow: 'm', by: 'partner' })], 'A')), /Пропуски/);
    expect(n?.text).toMatch(/Беларусь \(2013–2014\)/);
    expect(n?.text).toMatch(/не нули/);
  });
  test('в итоге сказано, чего в нём не хватает и сколько это было раньше', async () => {
    const n = find(await notes(sheet(['RUS'], [block('A', { flow: 'm' })], 'A')), /Итог неполный/);
    // Беларусь: 500 из 2600 в 2012 году
    expect(n?.text).toBe('Нет данных о торговле с Беларусью за 2013–2014 годы: не отчиталась ни одна сторона. В 2012 году на неё приходилось 19,2 % импорта. Поэтому разница с другими годами показывает пропуск в данных, а не то, как менялась торговля.');
  });
  test('рост от маленькой базы', async () => {
    const n = find(await notes(sheet(['KGZ'], [block('A')], 'РОСТ(A)')), /маленькой базы/);
    expect(n?.text).toMatch(/меньше 1 млн \$/);
    expect(find(await notes(sheet(['KGZ'], [block('A')], 'A')), /маленькой базы/)).toBeUndefined();
  });
  test('мало лет', async () => {
    expect(find(await notes(sheet(['KGZ'], [block('A')], 'A')), /3 года/)).toBeTruthy();
    // Один год выбран нарочно: это сравнение стран, а не тенденция
    expect(find(await notes(sheet(['KGZ'], [block('A')], 'A', { years: [2013, 2013] })), /год/)).toBeUndefined();
  });
  test('последний год BACI предварительный', async () => {
    expect(find(await notes(sheet(['KGZ'], [block('A')], 'A')), /2014 год/)).toBeTruthy();
    expect(find(await notes(sheet(['KGZ'], [block('A')], 'A', { years: [2012, 2013] })), /предварительн/)).toBeUndefined();
  });
  test('сумма зависит от версии кодов', async () => {
    const files = miniFiles();
    files.set('baci/f/KGZ/m/partners-hs17.parquet', { p: [156, 156], t: [1, 2], v: [705, 2150] });
    const n = find(await notes(sheet(['KGZ'], [block('A', { flow: 'm' })], 'A'), files), /верси/);
    expect(n?.text).toMatch(/из Китая в 2014 году: 1,2 млн \$ по кодам 2012 года и 2,15 млн \$ по кодам 2017 года/);
    expect(find(await notes(sheet(['KGZ'], [block('A', { flow: 'x' })], 'A'), files), /верси/)).toBeUndefined();
  });
  test('индексы цен: это средняя цена килограмма', async () => {
    const s = sheet(['KGZ'], [block('V', { by: 'product', level: 6 }), block('Q', { by: 'product', level: 6, weight: true })], 'ФИШЕР(V; Q)');
    expect(find(await notes(s), /килограмм/)).toBeTruthy();
  });
  test('совпадение потоков ещё не реэкспорт', async () => {
    const s = sheet(['KGZ'], [block('A', { flow: 'm', partners: ['CHN'], by: 'product' }), block('B', { partners: ['RUS'], by: 'product' })], 'МИН(A; B)');
    expect(find(await notes(s), /реэкспорт/)).toBeTruthy();
  });
  test('группа как одно целое: внутренняя торговля тоже внутри', async () => {
    expect(find(await notes(sheet(['u:eaeu'], [block('A')], 'A')), /между собой/)).toBeTruthy();
    expect(find(await notes(sheet(['u:eaeu'], [block('A', { exceptPartners: ['g:eaeu'] })], 'A')), /между собой/)).toBeUndefined();
  });
  test('каких лет не хватает у показателя Всемирного банка', async () => {
    const s = sheet(['KGZ', 'KAZ'], [block('A'), { id: 'G', kind: 'macro', who: 'this', code: 'NY.GDP.MKTP.CD' }], 'A/G');
    const n = find(await notes(s), /Всемирного банка/);
    expect(n?.text).toBe('ВВП в текущих ценах: Кыргызстан (2014), Казахстан (2012, 2014).');
  });
  test('страны, для которых данных нет, перечислены', async () => {
    const s = sheet(['KGZ', 'DEU'], [block('A', { by: 'product', level: 6 })], 'A');
    expect(find(await notes(s), /не для всех стран/)?.text).toMatch(/Германия/);
  });
});
