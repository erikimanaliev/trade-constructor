import { docLang } from '@/i18n/t';
import { strToU8, zipSync } from 'fflate';
import { quoteSheet } from '@/engine/lang/excel';
import { ACCENT, HEAT, INK, LINE, MUTED, themeXml } from './theme';

export { quoteSheet };

/**
 * Книга Excel без сторонних библиотек: ячейки, стили, живые формулы рядом с посчитанными значениями и обычные
 * графики Excel, которые можно править. Порядок элементов в XML важен: Excel строже других программ.
 */
export interface Style {
  font?: { b?: boolean; i?: boolean; u?: boolean; size?: number; color?: string; /** Моноширинный: для кода и формул */ mono?: boolean };
  fill?: string;
  /** Числовой формат в английской записи: Excel сам покажет его по-русски */
  num?: string;
  h?: 'left' | 'center' | 'right';
  v?: 'top' | 'center';
  wrap?: boolean;
  indent?: number;
  /** Цвет линии сверху и снизу */
  top?: string;
  bottom?: string;
}

export interface Cell {
  v?: string | number | null;
  /** Формула с английскими именами функций и запятыми, без знака равенства */
  f?: string;
  /** Формула массива: Excel считает её сразу по всем строкам */
  array?: boolean;
  s?: Style;
  /** Адрес страницы или место в книге вида #'Лист'!A1 */
  link?: string;
}

/** Диапазон для графика: адрес и копия значений, чтобы график был виден и до пересчёта. */
export interface Ref<T> {
  f: string;
  v: (T | null)[];
}

export interface Series {
  name: Ref<string>;
  cats?: Ref<string>;
  /** Для точечного графика */
  xs?: Ref<number>;
  /** Для пузырьков: площадь кружка */
  sizes?: Ref<number>;
  vals: Ref<number>;
  color: string;
  dash?: boolean;
  /** Только точки, без линии */
  dots?: boolean;
  /** Без точек, только линия (для точечного графика) */
  line?: boolean;
}

export interface Chart {
  kind: 'line' | 'area' | 'share' | 'bar' | 'column' | 'scatter' | 'bubble';
  title: string;
  /** Строка и столбец левого верхнего угла, высота в строках, ширина в столбцах */
  at: [number, number, number, number];
  series: Series[];
  xTitle?: string;
  yTitle?: string;
  yFormat: string;
  xFormat?: string;
  /** Подписывать каждый такой период */
  skip?: number;
  log?: boolean;
}

export interface SheetOptions {
  widths?: number[];
  /** Сколько строк и столбцов закрепить */
  freeze?: [number, number];
  grid?: boolean;
  tab?: string;
  portrait?: boolean;
  /** Строка шапки: повторяется на каждой странице печати */
  head?: number;
  /** Диапазон с фильтром в шапке */
  filter?: string;
  /** Где числа нарочно записаны текстом (годы в шапке): без зелёных уголков */
  texts?: string;
  /** Диапазон, который Excel сам закрасит по величине: чем больше число, тем темнее */
  heat?: string;
}

export function column(n: number): string {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export const addr = (row: number, col: number, fixed = false) => (fixed ? `$${column(col)}$${row}` : `${column(col)}${row}`);

/** Имя листа по правилам Excel: до 31 знака, без : \ / ? * [ ], без повторов. */
export function sheetName(s: string, used: Set<string>): string {
  const clean = s.replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').replace(/^[' ]+|[' ]+$/g, '') || 'Лист';
  let out = clean.slice(0, 31).trim();
  for (let n = 2; used.has(out.toLowerCase()); n++) out = `${clean.slice(0, 30 - String(n).length).trim()} ${n}`;
  used.add(out.toLowerCase());
  return out;
}

const position = (a: string): [number, number] => {
  const m = /^([A-Z]+)(\d+)$/.exec(a)!;
  return [Number(m[2]), [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)];
};

export class Sheet {
  readonly rows: (Cell | undefined)[][] = [];
  readonly heights = new Map<number, number>();
  readonly charts: Chart[] = [];
  constructor(
    readonly name: string,
    readonly opt: SheetOptions = {},
  ) {}

  /** Строки и столбцы считаются с единицы, как на листе */
  set(row: number, col: number, cell: Cell): void {
    (this.rows[row - 1] ??= [])[col - 1] = cell;
  }

  get = (row: number, col: number): Cell | undefined => this.rows[row - 1]?.[col - 1];

  private read<T>(range: string, take: (v: Cell['v']) => T | null): Ref<T> {
    const [a, b = a] = range.split(':').map(position);
    const v: (T | null)[] = [];
    for (let r = a[0]; r <= b[0]; r++) for (let c = a[1]; c <= b[1]; c++) v.push(take(this.get(r, c)?.v));
    const at = `${addr(a[0], a[1], true)}${range.includes(':') ? `:${addr(b[0], b[1], true)}` : ''}`;
    return { f: `${quoteSheet(this.name)}!${at}`, v };
  }

  text = (range: string): Ref<string> => this.read(range, (v) => (v === undefined || v === null ? null : String(v)));
  numbers = (range: string): Ref<number> => this.read(range, (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
}

// ---------- XML ----------
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const DRAW = 'http://schemas.openxmlformats.org/drawingml/2006';

/** Экранирует текст и выбрасывает управляющие знаки, которых в XML быть не может. */
export const esc = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const relsXml = (list: { id: string; type: string; target: string; external?: boolean }[]) =>
  `${HEAD}<Relationships xmlns="${PKG}/relationships">${list
    .map((r) => `<Relationship Id="${r.id}" Type="${r.type.startsWith('http') ? r.type : `${REL}/${r.type}`}" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`)
    .join('')}</Relationships>`;

export const typesXml = (list: [string, string][], extra = '') =>
  `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${extra}${list
    .map(([p, t]) => `<Override PartName="/${p}" ContentType="application/vnd.${t}+xml"/>`)
    .join('')}</Types>`;

export interface Props {
  title: string;
  /** Дата выгрузки 2026-12-24 */
  date: string;
  about?: string;
}

const APP = 'Конструктор внешней торговли';

export const coreXml = (p: Props) =>
  `${HEAD}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(p.title)}</dc:title><dc:creator>${APP}</dc:creator>${p.about ? `<dc:description>${esc(p.about)}</dc:description>` : ''}<dc:language>${docLang()}</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${p.date}T00:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${p.date}T00:00:00Z</dcterms:modified></cp:coreProperties>`;

export const appXml = `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>${APP}</Application></Properties>`;

export const ROOT_RELS = (main: string) =>
  relsXml([
    { id: 'rId1', type: 'officeDocument', target: main },
    { id: 'rId2', type: `${PKG}/relationships/metadata/core-properties`, target: 'docProps/core.xml' },
    { id: 'rId3', type: 'extended-properties', target: 'docProps/app.xml' },
  ]);

/** Собирает архив. Дата внутри постоянная, чтобы одинаковый расчёт давал одинаковый файл. */
export function pack(parts: [string, string | Uint8Array][], date: string): Uint8Array {
  const [y, m, d] = date.split('-').map(Number);
  const mtime = new Date(y, m - 1, d);
  return zipSync(Object.fromEntries(parts.map(([p, x]) => [p, typeof x === 'string' ? strToU8(x) : x])), { level: 6, mtime });
}

// ---------- Стили ----------
const LINK: Style = { font: { u: true, color: ACCENT } };

class Styles {
  private pools = { font: ['<font><sz val="11"/><name val="Calibri"/><family val="2"/><charset val="204"/></font>'], fill: ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], border: ['<border><left/><right/><top/><bottom/><diagonal/></border>'], num: [] as string[], xf: ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'] };
  private known = new Map<Style, number>();

  private add(kind: keyof Styles['pools'], xml: string): number {
    const list = this.pools[kind];
    const at = list.indexOf(xml);
    return at >= 0 ? at : list.push(xml) - 1;
  }

  id(s: Style | undefined): number {
    if (!s) return 0;
    let n = this.known.get(s);
    if (n === undefined) this.known.set(s, (n = this.make(s)));
    return n;
  }

  private make({ font: f, fill, num, h, v, wrap, indent, top, bottom }: Style): number {
    const font = f ? this.add('font', `<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}${f.u ? '<u/>' : ''}<sz val="${f.size ?? 11}"/>${f.color ? `<color rgb="FF${f.color}"/>` : ''}<name val="${f.mono ? 'Consolas' : 'Calibri'}"/><family val="${f.mono ? 3 : 2}"/><charset val="204"/></font>`) : 0;
    const paint = fill ? this.add('fill', `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (tag: string, c?: string) => (c ? `<${tag} style="thin"><color rgb="FF${c}"/></${tag}>` : `<${tag}/>`);
    const border = top || bottom ? this.add('border', `<border><left/><right/>${side('top', top)}${side('bottom', bottom)}<diagonal/></border>`) : 0;
    // Свои форматы нумеруются с 164: меньшие номера заняты встроенными
    const fmt = num ? 164 + this.add('num', esc(num)) : 0;
    const align = h || v || wrap || indent ? `<alignment${h ? ` horizontal="${h}"` : ''}${v ? ` vertical="${v}"` : ''}${wrap ? ' wrapText="1"' : ''}${indent ? ` indent="${indent}"` : ''}/>` : '';
    return this.add('xf', `<xf numFmtId="${fmt}" fontId="${font}" fillId="${paint}" borderId="${border}" xfId="0"${fmt ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${paint ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${align ? ` applyAlignment="1">${align}</xf>` : '/>'}`);
  }

  xml(): string {
    const { font, fill, border, num, xf } = this.pools;
    const list = (tag: string, x: string[]) => `<${tag} count="${x.length}">${x.join('')}</${tag}>`;
    return `${HEAD}<styleSheet xmlns="${MAIN}">${num.length ? list('numFmts', num.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${f}"/>`)) : ''}${list('fonts', font)}${list('fills', fill)}${list('borders', border)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', xf)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>`;
  }
}

class Strings {
  private at = new Map<string, number>();
  private used = 0;
  id(s: string): number {
    this.used++;
    let n = this.at.get(s);
    if (n === undefined) this.at.set(s, (n = this.at.size));
    return n;
  }
  xml(): string {
    // _x0041_ внутри строки Excel прочитал бы как код знака
    const safe = (s: string) => esc(s).replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_');
    return `${HEAD}<sst xmlns="${MAIN}" count="${this.used}" uniqueCount="${this.at.size}">${[...this.at.keys()].map((s) => `<si><t${/^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : ''}>${safe(s)}</t></si>`).join('')}</sst>`;
  }
}

// ---------- Лист ----------
/** Ответ функции НД(): на графике такая точка остаётся пустой */
export const NA = '#N/A';

interface Links {
  list: { id: string; type: string; target: string; external?: boolean }[];
}

function sheetXml(s: Sheet, first: boolean, styles: Styles, strings: Strings, links: Links, cached: boolean): string {
  const rows: string[] = [];
  const hyper: string[] = [];
  let wide = 1;
  s.rows.forEach((line, i) => {
    if (!line) return;
    const r = i + 1;
    let out = '';
    line.forEach((c, j) => {
      if (!c) return;
      const at = addr(r, j + 1);
      const id = styles.id(c.s ?? (c.link ? LINK : undefined));
      const style = id ? ` s="${id}"` : '';
      if (c.link) hyper.push(linkXml(at, c.link, links));
      const v = typeof c.v === 'number' ? (Number.isFinite(c.v) ? c.v : null) : (c.v ?? null);
      if (c.f) {
        const value = v === null || !cached ? '' : `<v>${typeof v === 'string' ? esc(v) : v}</v>`;
        out += `<c r="${at}"${style}${v === NA ? ' t="e"' : typeof v === 'string' ? ' t="str"' : ''}><f${c.array ? ` t="array" ref="${at}"` : ''}>${esc(c.f)}</f>${value}</c>`;
      } else if (v === null) out += id ? `<c r="${at}"${style}/>` : '';
      else out += typeof v === 'string' ? `<c r="${at}"${style} t="s"><v>${strings.id(v.slice(0, 32767))}</v></c>` : `<c r="${at}"${style}><v>${v}</v></c>`;
    });
    wide = Math.max(wide, line.length);
    const ht = s.heights.get(r);
    rows.push(`<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${out}</row>`);
  });
  const o = s.opt;
  const [fr, fc] = o.freeze ?? [0, 0];
  const pane = fr || fc ? (fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight') : '';
  const corner = addr(fr + 1, fc + 1);
  return (
    `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr>${o.tab ? `<tabColor rgb="FF${o.tab}"/>` : ''}<pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${addr(Math.max(1, s.rows.length), wide)}"/>` +
    `<sheetViews><sheetView${o.grid ? '' : ' showGridLines="0"'}${first ? ' tabSelected="1"' : ''} workbookViewId="0">` +
    (pane ? `<pane${fc ? ` xSplit="${fc}"` : ''}${fr ? ` ySplit="${fr}"` : ''} topLeftCell="${corner}" activePane="${pane}" state="frozen"/><selection pane="${pane}" activeCell="${corner}" sqref="${corner}"/>` : '<selection activeCell="A1" sqref="A1"/>') +
    `</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
    (o.widths?.length ? `<cols>${o.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '') +
    `<sheetData>${rows.join('')}</sheetData>` +
    (o.filter ? `<autoFilter ref="${o.filter}"/>` : '') +
    (o.heat ? `<conditionalFormatting sqref="${o.heat}"><cfRule type="colorScale" priority="1"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF${HEAT}"/></colorScale></cfRule></conditionalFormatting>` : '') +
    (hyper.length ? `<hyperlinks>${hyper.join('')}</hyperlinks>` : '') +
    `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${o.portrait ? 'portrait' : 'landscape'}" fitToHeight="0"/>` +
    `<headerFooter><oddFooter>&amp;L${esc(s.name.replace(/&/g, '&&'))}&amp;R&amp;P / &amp;N</oddFooter></headerFooter>` +
    (o.texts ? `<ignoredErrors><ignoredError sqref="${o.texts}" numberStoredAsText="1"/></ignoredErrors>` : '') +
    (s.charts.length ? `<drawing r:id="${drawingId(links)}"/>` : '') +
    '</worksheet>'
  );
}

function linkXml(at: string, link: string, links: Links): string {
  if (link.startsWith('#')) return `<hyperlink ref="${at}" location="${esc(link.slice(1))}"/>`;
  // Часть после решётки Excel хранит отдельно и сам приклеивает обратно
  const cut = link.indexOf('#');
  const id = `rId${links.list.length + 1}`;
  links.list.push({ id, type: 'hyperlink', target: cut < 0 ? link : link.slice(0, cut), external: true });
  return `<hyperlink ref="${at}" r:id="${id}"${cut < 0 ? '' : ` location="${esc(link.slice(cut + 1))}"`}/>`;
}

function drawingId(links: Links): string {
  const id = `rId${links.list.length + 1}`;
  links.list.push({ id, type: 'drawing', target: '' });
  return id;
}

// ---------- График ----------
const paint = (c: string) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
const font = (size: number, color: string, b = false) => `sz="${size}" b="${b ? 1 : 0}"`.concat(`>${paint(color)}`);
const txPr = (size: number, color: string) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr ${font(size, color)}</a:defRPr></a:pPr><a:endParaRPr lang="${docLang()}"/></a:p></c:txPr>`;
const heading = (text: string, size: number, color: string, b: boolean) =>
  `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr ${font(size, color, b)}</a:defRPr></a:pPr><a:r><a:rPr lang="${docLang()}" ${font(size, color, b)}</a:rPr><a:t>${esc(text)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;

const points = (v: (string | number | null)[]) => `<c:ptCount val="${v.length}"/>${v.map((x, i) => (x === null ? '' : `<c:pt idx="${i}"><c:v>${typeof x === 'string' ? esc(x) : x}</c:v></c:pt>`)).join('')}`;
const strRef = (r: Ref<string>) => `<c:strRef><c:f>${esc(r.f)}</c:f><c:strCache>${points(r.v)}</c:strCache></c:strRef>`;
const numRef = (r: Ref<number>) => `<c:numRef><c:f>${esc(r.f)}</c:f><c:numCache><c:formatCode>General</c:formatCode>${points(r.v)}</c:numCache></c:numRef>`;

function chartXml(c: Chart): string {
  const [AX, AY] = [50010001, 50010002];
  const stroke = (s: Series, w: number) => `<a:ln w="${w}" cap="rnd">${paint(s.color)}${s.dash ? '<a:prstDash val="dash"/>' : ''}<a:round/></a:ln>`;
  const filled = c.kind === 'area' || c.kind === 'share' || c.kind === 'bar' || c.kind === 'column';
  const xy = c.kind === 'scatter' || c.kind === 'bubble';
  const ser = c.series
    .map((s, i) => {
      const shape = c.kind === 'bubble' ? `<a:solidFill><a:srgbClr val="${s.color}"><a:alpha val="62000"/></a:srgbClr></a:solidFill><a:ln w="9525">${paint('FFFFFF')}</a:ln>` : filled ? `${paint(s.color)}<a:ln w="9525">${paint('FFFFFF')}</a:ln>` : s.dots ? '<a:ln w="19050"><a:noFill/></a:ln>' : stroke(s, 25400);
      const marker = s.dots ? `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr>${paint(s.color)}<a:ln w="6350">${paint('FFFFFF')}</a:ln></c:spPr></c:marker>` : '<c:marker><c:symbol val="none"/></c:marker>';
      const start = `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx>${strRef(s.name)}</c:tx><c:spPr>${shape}</c:spPr>`;
      if (c.kind === 'scatter') return `${start}${marker}<c:xVal>${numRef(s.xs!)}</c:xVal><c:yVal>${numRef(s.vals)}</c:yVal><c:smooth val="0"/></c:ser>`;
      if (c.kind === 'bubble') return `${start}<c:invertIfNegative val="0"/><c:xVal>${numRef(s.xs!)}</c:xVal><c:yVal>${numRef(s.vals)}</c:yVal><c:bubbleSize>${numRef(s.sizes!)}</c:bubbleSize><c:bubble3D val="0"/></c:ser>`;
      const data = `<c:cat>${strRef(s.cats!)}</c:cat><c:val>${numRef(s.vals)}</c:val>`;
      if (c.kind === 'line') return `${start}${marker}${data}<c:smooth val="0"/></c:ser>`;
      return `${start}${c.kind === 'bar' || c.kind === 'column' ? '<c:invertIfNegative val="0"/>' : ''}${data}</c:ser>`;
    })
    .join('');
  const ids = `<c:axId val="${AX}"/><c:axId val="${AY}"/>`;
  const body = {
    line: `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${ids}</c:lineChart>`,
    area: `<c:areaChart><c:grouping val="stacked"/><c:varyColors val="0"/>${ser}${ids}</c:areaChart>`,
    share: `<c:areaChart><c:grouping val="percentStacked"/><c:varyColors val="0"/>${ser}${ids}</c:areaChart>`,
    bar: `<c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="60"/>${ids}</c:barChart>`,
    column: `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="60"/>${ids}</c:barChart>`,
    scatter: `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}${ids}</c:scatterChart>`,
    bubble: `<c:bubbleChart><c:varyColors val="0"/>${ser}<c:bubbleScale val="30"/><c:showNegBubbles val="0"/><c:sizeRepresents val="area"/>${ids}</c:bubbleChart>`,
  }[c.kind];
  const hair = `<c:spPr><a:ln w="6350">${paint(LINE)}</a:ln></c:spPr>`;
  const grid = `<c:majorGridlines>${hair}</c:majorGridlines>`;
  const across = c.kind === 'bar';
  const scale = (log?: boolean, back?: boolean) => `<c:scaling>${log ? '<c:logBase val="10"/>' : ''}<c:orientation val="${back ? 'maxMin' : 'minMax'}"/></c:scaling>`;
  const ticks = (color: string) => `<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln w="6350">${paint(color)}</a:ln></c:spPr>${txPr(1000, MUTED)}`;
  const numbers = (id: number, other: number, pos: string, format: string, title?: string, crosses = 'autoZero', log?: boolean, lines = true) =>
    `<c:valAx><c:axId val="${id}"/>${scale(log)}<c:delete val="0"/><c:axPos val="${pos}"/>${lines ? grid : ''}${title ? heading(title, 1000, MUTED, false) : ''}<c:numFmt formatCode="${esc(format)}" sourceLinked="0"/>${ticks(LINE)}<c:crossAx val="${other}"/><c:crosses val="${crosses}"/><c:crossBetween val="${c.kind === 'line' || c.kind === 'area' || c.kind === 'share' || xy ? 'midCat' : 'between'}"/></c:valAx>`;
  const x =
    xy
      ? numbers(AX, AY, 'b', c.xFormat ?? c.yFormat, c.xTitle, 'autoZero', c.log)
      : `<c:catAx><c:axId val="${AX}"/>${scale(false, across)}<c:delete val="0"/><c:axPos val="${across ? 'l' : 'b'}"/>${c.xTitle ? heading(c.xTitle, 1000, MUTED, false) : ''}<c:numFmt formatCode="General" sourceLinked="0"/>${ticks(MUTED)}<c:crossAx val="${AY}"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>${c.skip ? `<c:tickLblSkip val="${c.skip}"/><c:tickMarkSkip val="${c.skip}"/>` : ''}<c:noMultiLvlLbl val="1"/></c:catAx>`;
  const y = numbers(AY, AX, across ? 'b' : 'l', c.kind === 'share' ? '0%' : c.yFormat, c.yTitle, across ? 'max' : 'autoZero', c.log);
  return (
    `${HEAD}<c:chartSpace xmlns:c="${DRAW}/chart" xmlns:a="${DRAW}/main" xmlns:r="${REL}"><c:date1904 val="0"/><c:roundedCorners val="0"/>` +
    `<c:chart>${heading(c.title, 1300, INK, true)}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${body}${x}${y}</c:plotArea>` +
    (c.series.length > 1 ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${txPr(1000, INK)}</c:legend>` : '') +
    `<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/><c:extLst><c:ext uri="{56B9EC1D-385E-4148-901F-78D8002777C0}" xmlns:c16r3="http://schemas.microsoft.com/office/drawing/2017/03/chart"><c16r3:dataDisplayOptions16><c16r3:dispNaAsBlank val="1"/></c16r3:dataDisplayOptions16></c:ext></c:extLst></c:chart><c:spPr>${paint('FFFFFF')}<a:ln><a:noFill/></a:ln></c:spPr>${txPr(1000, INK)}</c:chartSpace>`
  );
}

function drawingXml(charts: Chart[]): string {
  const anchor = (c: Chart, i: number) => {
    const [row, col, high, wide] = c.at;
    const mark = (tag: string, x: number, y: number) => `<xdr:${tag}><xdr:col>${x}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${y}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
    return (
      `<xdr:twoCellAnchor editAs="oneCell">${mark('from', col - 1, row - 1)}${mark('to', col - 1 + wide, row - 1 + high)}` +
      `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="График ${i + 1}" descr="${esc(c.title)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
      `<a:graphic><a:graphicData uri="${DRAW}/chart"><c:chart xmlns:c="${DRAW}/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`
    );
  };
  return `${HEAD}<xdr:wsDr xmlns:xdr="${DRAW}/spreadsheetDrawing" xmlns:a="${DRAW}/main" xmlns:r="${REL}">${charts.map(anchor).join('')}</xdr:wsDr>`;
}

// ---------- Книга ----------
/** cached: false не пишет посчитанные значения. Так проверка убеждается, что числа даёт сам Excel, а не мы. */
export function writeXlsx(sheets: Sheet[], props: Props, cached = true): Uint8Array {
  const styles = new Styles();
  const strings = new Strings();
  const parts: [string, string][] = [];
  const types: [string, string][] = [['xl/workbook.xml', 'openxmlformats-officedocument.spreadsheetml.sheet.main']];
  let drawings = 0;
  let charts = 0;
  sheets.forEach((s, i) => {
    const n = i + 1;
    const links: Links = { list: [] };
    const xml = sheetXml(s, !i, styles, strings, links, cached);
    parts.push([`xl/worksheets/sheet${n}.xml`, xml]);
    types.push([`xl/worksheets/sheet${n}.xml`, 'openxmlformats-officedocument.spreadsheetml.worksheet']);
    if (s.charts.length) {
      drawings++;
      links.list.find((l) => l.type === 'drawing')!.target = `../drawings/drawing${drawings}.xml`;
      parts.push([`xl/drawings/drawing${drawings}.xml`, drawingXml(s.charts)]);
      types.push([`xl/drawings/drawing${drawings}.xml`, 'openxmlformats-officedocument.drawing']);
      const own = s.charts.map((c, k) => {
        charts++;
        parts.push([`xl/charts/chart${charts}.xml`, chartXml(c)]);
        types.push([`xl/charts/chart${charts}.xml`, 'openxmlformats-officedocument.drawingml.chart']);
        return { id: `rId${k + 1}`, type: 'chart', target: `../charts/chart${charts}.xml` };
      });
      parts.push([`xl/drawings/_rels/drawing${drawings}.xml.rels`, relsXml(own)]);
    }
    if (links.list.length) parts.push([`xl/worksheets/_rels/sheet${n}.xml.rels`, relsXml(links.list)]);
  });
  const names = sheets.flatMap((s, i) => [
    ...(s.opt.filter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${esc(`${quoteSheet(s.name)}!${s.opt.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}`)}</definedName>`] : []),
    ...(s.opt.head ? [`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${esc(`${quoteSheet(s.name)}!$${s.opt.head}:$${s.opt.head}`)}</definedName>`] : []),
  ]);
  const book =
    `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><workbookPr defaultThemeVersion="124226"/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews>` +
    `<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${names.length ? `<definedNames>${names.join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const k = sheets.length;
  const rels = relsXml([
    ...sheets.map((_, i) => ({ id: `rId${i + 1}`, type: 'worksheet', target: `worksheets/sheet${i + 1}.xml` })),
    { id: `rId${k + 1}`, type: 'theme', target: 'theme/theme1.xml' },
    { id: `rId${k + 2}`, type: 'styles', target: 'styles.xml' },
    { id: `rId${k + 3}`, type: 'sharedStrings', target: 'sharedStrings.xml' },
  ]);
  types.push(
    ['xl/theme/theme1.xml', 'openxmlformats-officedocument.theme'],
    ['xl/styles.xml', 'openxmlformats-officedocument.spreadsheetml.styles'],
    ['xl/sharedStrings.xml', 'openxmlformats-officedocument.spreadsheetml.sharedStrings'],
    ['docProps/core.xml', 'openxmlformats-package.core-properties'],
    ['docProps/app.xml', 'openxmlformats-officedocument.extended-properties'],
  );
  return pack(
    [
      ['[Content_Types].xml', typesXml(types)],
      ['_rels/.rels', ROOT_RELS('xl/workbook.xml')],
      ['docProps/core.xml', coreXml(props)],
      ['docProps/app.xml', appXml],
      ['xl/workbook.xml', book],
      ['xl/_rels/workbook.xml.rels', rels],
      ['xl/theme/theme1.xml', themeXml('Calibri')],
      ['xl/styles.xml', styles.xml()],
      ['xl/sharedStrings.xml', strings.xml()],
      ...parts,
    ],
    props.date,
  );
}
