import { count, fmt, years as spans } from '../format';
import type { Note } from '../outcome';
import { countryLabel } from '../refs';
import type { Store } from './store';
import { readMacroIndex } from './macro';

/**
 * Что не так с самими числами источников. Расчёт верен, а число в источнике сломано, округлено, посчитано на другой
 * территории или в другой денежной единице. Каждая оговорка появляется, только когда такое число вошло в ответ.
 */
export interface Use {
  code: string;
  iso: string;
  years: number[];
}

interface File {
  from: number;
  v: Record<string, (number | null)[]>;
}

const warn = (title: string, text: string): Note => ({ level: 'warn', title, text });
const info = (title: string, text: string): Note => ({ level: 'info', title, text });
const num = (v: number) => fmt(v, Math.abs(v) >= 10 ? 1 : 2);
const more = (n: number) => (n > 0 ? ` и ещё ${count(n, 'страна', 'страны', 'стран')}` : '');
const some = (list: string[], max = 4) => `${list.slice(0, max).join(', ')}${more(list.length - max)}`;

export const GDP = ['NY.GDP.MKTP.CD', 'NY.GDP.MKTP.KD', 'NY.GDP.MKTP.KD.ZG'];
const [POP, PCAP, FX] = ['SP.POP.TOTL', 'NY.GDP.PCAP.CD', 'PA.NUS.FCRF'];
const WTO = ['TX.VAL.MRCH.CD.WT', 'TM.VAL.MRCH.CD.WT'];
const JOBS = 'SL.UEM.TOTL.ZS';
/** Средний тариф с весами и простое среднее того же вида */
const TARIFF: Record<string, string> = { 'TM.TAX.MRCH.WM.AR.ZS': 'TM.TAX.MRCH.SM.AR.ZS', 'TM.TAX.MRCH.WM.FN.ZS': 'TM.TAX.MRCH.SM.FN.ZS' };

/**
 * С какого года курс Всемирного банка стоит в другой денежной единице: евро и доллар вместо своих денег, у Зимбабве
 * и Венесуэлы новые деньги. Обычные деноминации (Беларусь, Турция, Азербайджан) банк пересчитал назад сам.
 */
const MONEY: Record<string, number[]> = {
  ...Object.fromEntries(['AUT', 'BEL', 'DEU', 'ESP', 'FIN', 'FRA', 'IRL', 'ITA', 'LUX', 'NLD', 'PRT', 'SMR'].map((i) => [i, [1999]])),
  GRC: [2001], SVN: [2007], CYP: [2008], MLT: [2008], SVK: [2009], EST: [2011], LVA: [2014], LTU: [2015], HRV: [2023],
  ECU: [2000], SLV: [2001], ZWE: [2009, 2025], VEN: [2018],
};
const era = (iso: string, y: number) => (MONEY[iso] ?? []).filter((m) => m <= y).length;

/** Годы, между которыми у страны сменились деньги, поэтому рост и снижение курса по ним не считают. */
export function newMoney(code: string, iso: string, years: number[]): { same: (a: string, b: string) => boolean; what: string; without: string } | null {
  if (code !== FX) return null;
  const cut = (MONEY[iso] ?? []).filter((m) => years.some((y) => y < m) && years.some((y) => y >= m));
  if (!cut.length) return null;
  return {
    same: (a, b) => era(iso, Number(a.slice(0, 4))) === era(iso, Number(b.slice(0, 4))),
    what: `с ${cut[cut.length - 1]} года курс стоит в другой денежной единице`,
    without: '',
  };
}

/** Торговля BACI и ВВП или население Всемирного банка относятся к разной территории. */
const CUSTOMS: Record<string, string> = {
  CHE: 'Швейцария считается вместе с Лихтенштейном. С общим ВВП оборот за 2024 год равен 79,6 % ВВП, а не 80,3',
  FRA: 'Франция считается вместе с Монако. С общим ВВП оборот за 2024 год равен 43,2 % ВВП, а не 43,3',
  USA: 'США считаются вместе с Пуэрто-Рико и Виргинскими островами. Общий ВВП за 2024 год неизвестен, оборот к нему не больше 17,1 %, а не 17,2',
};
const NATIONAL = /^(NY\.GDP\.(MKTP|PCAP)|SP\.POP|SL\.TLF)/;

export async function caveats(store: Store, uses: Use[], traders: string[] = []): Promise<Note[]> {
  if (!uses.length) return [];
  const index = await readMacroIndex(store);
  const files = new Map<string, Promise<File>>();
  const file = (code: string) => files.get(code) ?? (files.set(code, store.json<File>(`wb/${code}.json`)), files.get(code)!);
  const at = (f: File, iso: string, y: number) => f.v[iso]?.[y - f.from] ?? NaN;
  const by = (codes: string[]) => uses.filter((u) => codes.includes(u.code));
  const name = (code: string) => index[code]?.name ?? code;
  const out: Note[] = [];

  // Число есть у источника, но сайт его убрал. Это другое, чем «источник числа не дал»
  const removed = (await store.has('wb/dropped.json')) ? await store.json<Record<string, Record<string, Record<string, [number, string]>>>>('wb/dropped.json') : {};
  const WHY: Record<string, string> = {
    year: 'в этом году источник ошибся в пересчёте пошлин, ставка на один год выросла и вернулась обратно',
    lost: 'фактическая ставка на один год почти сравнялась со ставкой без льгот, и сайт счёл, что источник потерял льготы. Это правило сайта, а не ошибка, которую признал сам банк',
    wits: 'число не сходится с самой базой WITS, откуда его берёт банк',
    scale: 'таких расходов не бывает, у источника сбит масштаб',
    zero: 'вместо пропуска у источника стоит ноль, хотя торговля, производство и вложения в эти годы были',
  };
  const gone = new Map<string, string[]>();
  for (const u of uses) {
    const row = removed[u.code]?.[u.iso];
    const hit = row ? u.years.filter((y) => row[y]) : [];
    for (const why of new Set(hit.map((y) => row[y][1]))) {
      const l = hit.filter((y) => row[y][1] === why);
      const key = `${u.code}|${why}`;
      const at = l.length === 1 && why !== 'scale' ? `, у банка ${num(row[l[0]][0])} %` : '';
      gone.set(key, [...(gone.get(key) ?? []), `${countryLabel(u.iso)} (${spans(l)}${at})`]);
    }
  }
  if (gone.size) out.push(info('Часть чисел источника сайт не показывает', [...gone].map(([key, l]) => `${name(key.split('|')[0])}: ${some(l)}. Причина: ${WHY[key.split('|')[1]]}.`).join(' ')));

  // Одна поставка с запретительной пошлиной поднимает среднее с весами, а простое среднее остаётся обычным
  const odd = (await Promise.all(by(Object.keys(TARIFF)).map(async (u) => {
    const [w, s] = await Promise.all([file(u.code), file(TARIFF[u.code])]);
    return u.years.flatMap((y) => (at(w, u.iso, y) > 50 && at(w, u.iso, y) > 3 * at(s, u.iso, y) ? [`${countryLabel(u.iso)}, ${y} год: ${num(at(w, u.iso, y))} % при простом среднем ${num(at(s, u.iso, y))} %`] : []));
  }))).flat();
  if (odd.length) out.push(warn('Средний тариф выглядит ошибочным', `${[...new Set(odd)].slice(0, 3).join('; ')}. Число стоит так у Всемирного банка, правильного сайт не знает. Одно такое значение меняет среднее за период и оценки модели, поэтому посчитайте и без этого года.`));

  const fx = by([FX]).flatMap((u) => (newMoney(FX, u.iso, u.years) ? [`${countryLabel(u.iso)} (с ${(MONEY[u.iso] ?? []).filter((m) => u.years.some((y) => y < m) && u.years.some((y) => y >= m)).join(' и ')} года)`] : []));
  if (fx.length) out.push(warn('В ряду курса сменилась денежная единица', `${some(fx)}. До и после этого года курс стоит в разных деньгах, поэтому рост, снижение и индекс через эту границу не значат ни подешевения, ни подорожания. Берите годы по одну сторону от неё.`));

  const wide = [...new Set(uses.filter((u) => NATIONAL.test(u.code) && CUSTOMS[u.iso] && traders.includes(u.iso)).map((u) => u.iso))];
  if (wide.length) out.push(warn('Торговля и ВВП относятся к разной территории', `В данных о торговле у этих стран общая таможенная территория с соседями, а ВВП и население Всемирный банк даёт только по самой стране. Поэтому отношение немного завышено. ${wide.map((i) => CUSTOMS[i]).join('. ')}.`));

  // ВВП и население сам банк относит к разной территории: видно по тому, что их частное не равно его же ВВП на душу
  if (by(GDP).length && by([POP]).length) {
    const [g, p, c] = await Promise.all([file(GDP[0]), file(POP), file(PCAP)]);
    const both = by([POP]).filter((u) => by(GDP).some((x) => x.iso === u.iso));
    const far = [...new Map(both.map((u) => [u.iso, u])).values()].flatMap((u) => {
      const list = u.years.map((y) => ({ y, d: at(g, u.iso, y) / at(p, u.iso, y) / at(c, u.iso, y) - 1 })).filter((x) => Math.abs(x.d) > 0.01);
      const top = list.reduce((a, b) => (Math.abs(b.d) > Math.abs(a.d) ? b : a), { y: 0, d: 0 });
      return top.y ? [`${countryLabel(u.iso)} (в ${top.y} году на ${num(Math.abs(top.d) * 100)} % ${top.d < 0 ? 'меньше' : 'больше'})`] : [];
    });
    if (far.length) out.push(warn('ВВП и население посчитаны на разной территории', `Если разделить ВВП на население, выйдет не тот ВВП на душу, который даёт сам Всемирный банк: ${some(far)}. Для расчёта на жителя возьмите готовый показатель «${name(PCAP)}»: в нём территория одна и та же.`));
  }

  const small = (await Promise.all(by(WTO).map(async (u) => {
    const f = await file(u.code);
    const l = u.years.filter((y) => at(f, u.iso, y) < 1e7);
    return l.length ? [`${countryLabel(u.iso)} (${spans(l)})`] : [];
  }))).flat();
  if (small.length) out.push(warn('Торговля меньше точности источника', `Эти ряды ВТО стоят в целых миллионах долларов: ${some([...new Set(small)])}. Ноль здесь может значить не отсутствие торговли, а торговлю меньше миллиона, и рост от таких чисел ненадёжен.`));

  if (by([JOBS]).length) out.push(info('Безработица здесь это оценка МОТ', `Это модельная оценка, а не результат обследования в каждой стране. МОТ пересматривает её каждый год, а Всемирный банк берёт более раннюю версию, поэтому последние годы могут отличаться от сайта МОТ на несколько пунктов. Сама МОТ не советует по таким оценкам строить места стран.`));
  return out;
}
