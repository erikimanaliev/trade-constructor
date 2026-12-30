import { READ } from '@/engine/catalog/read';
import { refLink, type Ref } from '@/engine/catalog/refs';
import type { Outcome } from '@/engine/outcome';
import type { Paper } from './paper';
import { text } from './latex';
import type { ExportMeta, SourceLine } from './sources';

/** Список литературы: строкой по ГОСТ Р 7.0.5-2008 и записями BibTeX. */
const ru = (date: string) => date.split('-').reverse().join('.');
const plain = (s: string) => s.replace(/\\([&%#_$])/g, '$1').replace(/``/g, '“').replace(/''/g, '”').replace(/--/g, '–');

/** Поля записи BibTeX: в них журнал, том и страницы лежат по отдельности */
function fieldsOf(r: Ref): Record<string, string | undefined> {
  return Object.fromEntries([...r.bibtex.matchAll(/^ {2}(\w+) = \{(.*)\},?$/gm)].map(([, k, v]) => [k, k === 'url' || k === 'doi' ? v : plain(v)]));
}

/** «Muet, P.-A. and Rogoff, K.» -> «P.-A. Muet, K. Rogoff» */
const editors = (s: string) =>
  s
    .split(' and ')
    .map((e) => e.split(', ').reverse().join(' '))
    .join(', ');

const dot = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);

export function gost(r: Ref, date: string): string {
  const f = fieldsOf(r);
  const kind = /^@(\w+)/.exec(r.bibtex)![1];
  const [vol, no, p] = /[А-Яа-я]/.test(r.title) ? ['Т.', '№', 'С.'] : ['Vol.', 'No.', 'P.'];
  const link = r.doi ? ` DOI: ${r.doi}.` : r.url ? ` URL: ${r.url} (дата обращения: ${ru(date)}).` : '';
  const head = `${dot(r.authors)} `;
  const place = `${f.address}: ${f.publisher}, ${r.year}.`;
  const body =
    kind === 'article'
      ? `${r.title} // ${dot(f.journal!)} ${r.year}.${f.volume ? ` ${vol} ${f.volume}.` : ''}${f.number ? ` ${no} ${f.number}.` : ''} ${p} ${f.pages}.`
      : kind === 'book'
        ? `${dot(r.title)} ${place}`
        : kind === 'incollection'
          ? `${r.title} // ${f.booktitle}${f.editor ? ` / ed. by ${editors(f.editor)}` : ''}. ${place} ${p} ${f.pages}.`
          : kind === 'techreport'
            ? `${dot(r.title)} ${f.institution}, ${r.year}. (${f.number}).`
            : `${r.title} [Электронный ресурс]. ${f.howpublished}. ${r.year}.`;
  return head + body + link;
}

/** Литература по алфавиту: сначала кириллица, потом латиница, как принято в российских списках */
export function sorted(list: Ref[]): Ref[] {
  const rank = (r: Ref) => (/^[А-Яа-яЁё]/.test(r.authors) ? 0 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.authors.localeCompare(b.authors, 'ru') || a.year - b.year);
}

/** Скобки BibTeX считает даже после обратной черты, поэтому они записаны словами. Знаки вроде ^ и ₽ без замены ломают сборку статьи */
const tex = (s: string) => s.split(/([{}])/).map((x) => (x === '{' ? '\\textbraceleft{}' : x === '}' ? '\\textbraceright{}' : text(x))).join('').replace(/–/g, '--');
const entry = (kind: string, key: string, f: Record<string, string | undefined>) =>
  `@${kind}{${key},\n${Object.entries(f)
    .flatMap(([k, v]) => (v ? [`  ${k} = {${v}}`] : []))
    .join(',\n')}\n}`;

const dataEntry = (s: SourceLine, date: string) =>
  entry('misc', s.bib.key, {
    author: `{${tex(s.bib.author)}}`,
    title: `{${tex(s.bib.title)}}`,
    publisher: s.bib.publisher === s.bib.author ? undefined : tex(s.bib.publisher),
    year: date.slice(0, 4),
    note: tex([s.version, s.period && `данные за ${s.period}`, s.bib.note].filter(Boolean).join('; ')) || undefined,
    url: s.url,
    urldate: date,
  });

/** Файл BibTeX: сам расчёт, источники данных, статьи метода. */
export function bibFile(o: Outcome, p: Paper, meta: ExportMeta): string {
  const seen = new Set<string>();
  const data = p.sources.map((s) => {
    // У Банка России несколько наборов: ключи в файле не должны повторяться
    let key = s.bib.key;
    for (let k = 2; seen.has(key); k++) key = `${s.bib.key}${k}`;
    seen.add(key);
    return dataEntry({ ...s, bib: { ...s.bib, key, title: s.name.includes(': ') ? `${s.bib.title} (${s.name.split(': ')[1]})` : s.bib.title } }, meta.date);
  });
  const own = entry('misc', 'calculation', { title: `{${tex(o.title)}}`, howpublished: 'Конструктор внешней торговли', year: meta.date.slice(0, 4), url: meta.link, urldate: meta.date });
  return `% Расчёт «${o.title}», ${ru(meta.date)}\n% Кириллица: нужен biblatex с biber или bibtex8\n\n${[own, ...data, ...sorted(p.refs).map((r) => r.bibtex)].join('\n\n')}\n`;
}

/** По какому тексту сверена формула, теми же словами, что на странице. В списке литературы стоит сам источник, а прочитан бывает не он. */
export function checked(r: Ref): { t: string; link?: string } {
  const by = READ[r.id];
  if (!by) return { t: 'Полный текст открыть не удалось, формула по нему не сверена.' };
  if (by.how === 'text') return by.url === refLink(r) ? { t: 'Источник открыт, сверено по нему.' } : { t: 'Сверено по открытому тексту.', link: by.url };
  return { t: by.how === 'code' ? `Сам источник не прочитан, сверено по программе ${by.by}.` : `Сам источник не прочитан, сверено по работе, где метод описан: ${by.by}.`, link: by.url };
}
