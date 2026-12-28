import { docLang, en } from '@/i18n/t';
import { toOmml, type F } from '@/engine/formula';
import type { Grid, Part, Span } from './article';
import { ACCENT, themeXml } from './theme';
import { appXml, coreXml, esc, pack, relsXml, ROOT_RELS, typesXml } from './xlsx';

/**
 * Документ Word без сторонних библиотек. Оформление обычное для российских вузов: Times New Roman 12, полтора интервала,
 * абзац 1,25 см, поля 30, 15 и 20 мм. Всё сделано стилями, поэтому вид меняется в Word разом. Формулы правятся в редакторе
 * Word, номера таблиц, рисунков и формул это поля: после вставки в другой документ они пересчитаются.
 */
export interface Picture {
  png: Uint8Array;
  width: number;
  height: number;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const OPEN = 'http://schemas.openxmlformats.org';
const NS = `xmlns:w="${OPEN}/wordprocessingml/2006/main" xmlns:r="${OPEN}/officeDocument/2006/relationships" xmlns:m="${OPEN}/officeDocument/2006/math" xmlns:wp="${OPEN}/drawingml/2006/wordprocessingDrawing" xmlns:a="${OPEN}/drawingml/2006/main" xmlns:pic="${OPEN}/drawingml/2006/picture"`;

/** Размеры в двадцатых долях пункта: ширина текста на книжном и альбомном листе */
const WIDTH = 9354;
const WIDE = 14570;
/** Столько знаков формулы помещается между полем и её номером */
const LINE = 54;
/** Картинка: 16,5 см на 12 см, в единицах EMU */
const [PIC_W, PIC_H] = [5940000, 4320000];

const run = (t: string, props = '') => `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const field = (name: string, n: number) => `<w:fldSimple w:instr=" SEQ ${name} \\* ARABIC ">${run(String(n))}</w:fldSimple>`;
const inline = (f: F) => toOmml(f).replace(/^<m:oMathPara>|<\/m:oMathPara>$/g, '');
const para = (style: string, inner: string, props = '') => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${props}</w:pPr>${inner}</w:p>`;
/** Адрес или DOI. Знаки препинания после него к адресу не относятся */
const ADDRESS = /(https?:\/\/\S+?|\b10\.\d{4,9}\/\S+?)(?=[.,;)]*(?:\s|$))/;

class Writer {
  readonly out: string[] = [];
  readonly links: { id: string; type: string; target: string; external?: boolean }[] = [];
  /** Сколько нумерованных списков: у каждого свой счёт с единицы */
  lists = 0;
  private formulas = 0;
  private tables = 0;

  link(target: string, t: string, props = ''): string {
    const id = `link${this.links.length + 1}`;
    this.links.push({ id, type: 'hyperlink', target, external: true });
    return `<w:hyperlink r:id="${id}" w:history="1">${run(t, `<w:rStyle w:val="Hyperlink"/>${props}`)}</w:hyperlink>`;
  }

  spans(list: Span[], bold = false): string {
    const b = bold ? '<w:b/>' : '';
    return list
      .map((s) => {
        if (typeof s === 'string') return s.split(ADDRESS).map((t, i) => (i % 2 ? this.link(t.startsWith('http') ? t : `https://doi.org/${t}`, t) : t && run(t, b))).join('');
        if ('f' in s) return inline(s.f);
        const props = `${s.mono ? '<w:rStyle w:val="Code"/>' : ''}${s.b || bold ? '<w:b/>' : ''}`;
        return s.link ? this.link(s.link, s.t) : run(s.t, props);
      })
      .join('');
  }

  part(p: Part, title: string, chart?: Picture): void {
    // Длинный адрес в строке, растянутой по ширине, рвёт её на куски: такие абзацы ровняем по левому краю
    const side = (s: Span[]) => (s.some((x) => (typeof x === 'string' ? ADDRESS.test(x) : 'link' in x)) ? '<w:jc w:val="left"/>' : '');
    if (p.k === 'head') this.out.push(para('Heading1', run(p.t)));
    else if (p.k === 'text') this.out.push(para('Normal', this.spans(p.s), side(p.s)));
    else if (p.k === 'list') {
      const n = p.ordered ? 2 + this.lists++ : 1;
      for (const s of p.items) this.out.push(para('ListParagraph', this.spans(s), `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${n}"/></w:numPr>${side(s)}`));
    } else if (p.k === 'formula') this.formula(p.f, p.title);
    else if (p.k === 'grid') this.grid(p.g);
    else if (chart) {
      const k = Math.min(PIC_W / chart.width, PIC_H / chart.height);
      const size = [Math.round(chart.width * k), Math.round(chart.height * k)];
      this.out.push(para('Figure', pictureXml(title, size[0], size[1]), '<w:keepNext/>'), para('FigureCaption', `${run('Рисунок ')}${field('Рисунок', 1)}${run(`. ${title}`)}`));
    }
  }

  /** Формула посередине, номер справа. Держит это таблица без линий: так формула остаётся крупной */
  private formula(f: F, title?: string): void {
    if (title) this.out.push(para('Normal', run(`${title}:`), '<w:keepNext/>'));
    const cell = (w: number, inner: string) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${inner}</w:tc>`;
    const widths = [600, WIDTH - 1300, 700];
    this.out.push(
      `<w:tbl><w:tblPr><w:tblW w:w="${WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>${gridXml(widths)}` +
        `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(widths[0], para('Formula', ''))}${cell(widths[1], para('Formula', toOmml(f, LINE)))}${cell(widths[2], para('Formula', `${run('(')}${field('Формула', ++this.formulas)}${run(')')}`, '<w:jc w:val="right"/>'))}</w:tr></w:tbl>`,
      para('Gap', ''),
    );
  }

  private grid(g: Grid): void {
    const w = g.widths.map((x) => Math.round(x * (g.wide ? WIDE : WIDTH)));
    const lines = g.head.length > 0;
    const last = g.rows.length - 1;
    // Если таблица помещается на одну страницу, Word не разрывает её. Знак шрифтом 10 занимает в среднем 100 единиц
    const high = (r: Span[]) => Math.max(...r.map((c, j) => (typeof c === 'string' ? Math.ceil(c.length / ((w[j] - 170) / 100)) : 1)), 1);
    const keep = g.rows.reduce((s, r) => s + high(r), 0) <= (g.wide ? 25 : 42);
    const line = (tag: string) => `<w:${tag} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`;
    const row = (cells: Span[], head: boolean, i: number) => {
      const edge = head ? (i === g.head.length - 1 ? line('bottom') : '') : g.rules?.includes(i) ? line('top') : '';
      const props = `${keep && (head || i < last) ? '<w:keepNext/>' : ''}${g.wide ? TIGHT : ''}`;
      return `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>${cells
        .map((c, j) => {
          const jc = { l: '', c: 'center', r: 'right' }[g.align[j]];
          return `<w:tc><w:tcPr><w:tcW w:w="${w[j]}" w:type="dxa"/>${edge && `<w:tcBorders>${edge}</w:tcBorders>`}${head ? '<w:vAlign w:val="bottom"/>' : ''}</w:tcPr>${para('TableText', this.spans([c], head && (i === 0 || j === 0)), `${props}${jc && `<w:jc w:val="${jc}"/>`}`)}</w:tc>`;
        })
        .join('')}</w:tr>`;
    };
    if (g.caption) this.out.push(para('Caption', `${run('Таблица ')}${field('Таблица', ++this.tables)}${run(`. ${g.caption}`)}`));
    this.out.push(
      `<w:tbl><w:tblPr>${lines ? '<w:tblStyle w:val="Calculation"/>' : ''}<w:tblW w:w="${w.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>${gridXml(w)}${g.head.map((c, i) => row(c, true, i)).join('')}${g.rows.map((c, i) => row(c, false, i)).join('')}</w:tbl>`,
      g.notes?.length ? para('TableNote', this.spans([g.notes.join(' ')])) : para('Gap', ''),
    );
  }
}

const gridXml = (w: number[]) => `<w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>`;

const pictureXml = (title: string, cx: number, cy: number) =>
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="График" descr="${esc(title)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
  `<a:graphic><a:graphicData uri="${OPEN}/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="chart.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="chart"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
  `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

/** Поля 30, 15, 20 и 20 мм. У альбомного листа край для подшивки сверху */
const section = (wide: boolean) =>
  `<w:sectPr><w:footerReference w:type="default" r:id="footer"/>` +
  (wide
    ? '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1701" w:right="1134" w:bottom="851" w:left="1134" w:header="567" w:footer="454" w:gutter="0"/>'
    : '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="851" w:bottom="1134" w:left="1701" w:header="567" w:footer="567" w:gutter="0"/>') +
  '</w:sectPr>';

export function writeDocx(title: string, parts: Part[], date: string, chart?: Picture): Uint8Array {
  const w = new Writer();
  w.out.push(para('Title', run(title)), para('Subtitle', run('Методика и результаты расчёта')));
  const broad = (p?: Part) => p?.k === 'grid' && !!p.g.wide;
  let wide = false;
  parts.forEach((p, i) => {
    // Заголовок уходит на альбомный лист вместе со своей таблицей
    const next = broad(p) || (p.k === 'head' && broad(parts[i + 1]));
    if (next !== wide) {
      // Границу листа держит само примечание к таблице: отдельный абзац мог бы уйти на лишний пустой лист
      const end = w.out.length - 1;
      if (wide && w.out[end].includes('w:val="TableNote"')) w.out[end] = w.out[end].replace('</w:pPr>', `${section(wide)}</w:pPr>`);
      else w.out.push(`<w:p><w:pPr><w:pStyle w:val="Gap"/>${section(wide)}</w:pPr></w:p>`);
    }
    wide = next;
    w.part(p, title, chart);
  });
  const document = `${HEAD}<w:document ${NS}><w:body>${w.out.join('')}${section(wide)}</w:body></w:document>`;
  const main = 'openxmlformats-officedocument.wordprocessingml';
  return pack(
    [
      [
        '[Content_Types].xml',
        typesXml(
          [
            ['word/document.xml', `${main}.document.main`],
            ['word/styles.xml', `${main}.styles`],
            ['word/numbering.xml', `${main}.numbering`],
            ['word/settings.xml', `${main}.settings`],
            ['word/footer1.xml', `${main}.footer`],
            ['word/theme/theme1.xml', 'openxmlformats-officedocument.theme'],
            ['docProps/core.xml', 'openxmlformats-package.core-properties'],
            ['docProps/app.xml', 'openxmlformats-officedocument.extended-properties'],
          ],
          chart ? '<Default Extension="png" ContentType="image/png"/>' : '',
        ),
      ],
      ['_rels/.rels', ROOT_RELS('word/document.xml')],
      ['docProps/core.xml', coreXml({ title, date })],
      ['docProps/app.xml', appXml],
      ['word/document.xml', document],
      [
        'word/_rels/document.xml.rels',
        relsXml([
          { id: 'styles', type: 'styles', target: 'styles.xml' },
          { id: 'numbering', type: 'numbering', target: 'numbering.xml' },
          { id: 'settings', type: 'settings', target: 'settings.xml' },
          { id: 'theme', type: 'theme', target: 'theme/theme1.xml' },
          { id: 'footer', type: 'footer', target: 'footer1.xml' },
          ...(chart ? [{ id: 'chart', type: 'image', target: 'media/chart.png' }] : []),
          ...w.links,
        ]),
      ],
      ['word/styles.xml', STYLES],
      ['word/numbering.xml', numbering(w.lists)],
      ['word/settings.xml', SETTINGS],
      ['word/footer1.xml', `${HEAD}<w:ftr ${NS}>${para('Footer', `<w:fldSimple w:instr=" PAGE ">${run('1')}</w:fldSimple>`)}</w:ftr>`],
      ['word/theme/theme1.xml', themeXml('Times New Roman')],
      ...(chart ? ([['word/media/chart.png', chart.png]] as [string, Uint8Array][]) : []),
    ],
    date,
  );
}

// ---------- Стили ----------
const style = (id: string, name: string, ppr: string, rpr = '', { base = 'Normal', next = '' } = {}) =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${base && `<w:basedOn w:val="${base}"/>`}${next && `<w:next w:val="${next}"/>`}<w:qFormat/><w:pPr>${ppr}</w:pPr>${rpr && `<w:rPr>${rpr}</w:rPr>`}</w:style>`;
const letter = (id: string, name: string, rpr: string) => `<w:style w:type="character" w:styleId="${id}"><w:name w:val="${name}"/><w:qFormat/><w:rPr>${rpr}</w:rPr></w:style>`;
const size = (n: number) => `<w:sz w:val="${n}"/><w:szCs w:val="${n}"/>`;
const space = (before: number, after: number, line = 240) => `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>`;
/** На альбомном листе строки таблицы стоят плотнее, чтобы она поместилась целиком */
const TIGHT = space(15, 15);
const FLAT = '<w:ind w:firstLine="0"/>';
const ROMAN = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>';

const STYLES =
  `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${ROMAN}${size(24)}<w:lang w:val="${docLang()}" w:eastAsia="${docLang()}" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr>${space(0, 0, 360)}<w:ind w:firstLine="709"/><w:jc w:val="both"/></w:pPr></w:style>` +
  `<w:style w:type="character" w:default="1" w:styleId="DefaultFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>` +
  `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="85" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>` +
  style('Title', 'Title', `<w:keepNext/>${space(0, 120)}${FLAT}<w:jc w:val="center"/>`, `<w:b/>${size(32)}`, { next: 'Subtitle' }) +
  style('Subtitle', 'Subtitle', `<w:keepNext/>${space(0, 240)}${FLAT}<w:jc w:val="center"/>`, '', { next: 'Normal' }) +
  style('Heading1', 'heading 1', `<w:keepNext/><w:keepLines/>${space(280, 140)}<w:jc w:val="left"/><w:outlineLvl w:val="0"/>`, `<w:b/>${size(26)}`, { next: 'Normal' }) +
  style('ListParagraph', 'List Paragraph', '') +
  style('Caption', 'caption', `<w:keepNext/>${space(200, 80)}${FLAT}<w:jc w:val="left"/>`) +
  style('Figure', 'Рисунок', `${space(120, 0)}${FLAT}<w:jc w:val="center"/>`) +
  style('FigureCaption', 'Подпись рисунка', `${space(80, 200)}${FLAT}<w:jc w:val="center"/>`) +
  style('TableText', 'Текст таблицы', `${space(30, 30)}${FLAT}<w:jc w:val="left"/>`, size(20)) +
  style('TableNote', 'Примечание к таблице', `${space(80, 240)}${FLAT}<w:jc w:val="left"/>`, size(20)) +
  style('Formula', 'Формула', `${space(60, 60)}${FLAT}<w:jc w:val="center"/>`) +
  // Пустая строка после таблицы: без неё две таблицы подряд Word склеивает в одну
  style('Gap', 'Отступ', `<w:spacing w:before="0" w:after="0" w:line="160" w:lineRule="exact"/>${FLAT}`, size(4)) +
  style('Footer', 'footer', `${space(0, 0)}${FLAT}<w:jc w:val="center"/>`, size(20)) +
  letter('Code', 'Код', `<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>${size(21)}`) +
  letter('Hyperlink', 'Hyperlink', `<w:color w:val="${ACCENT}"/><w:u w:val="single"/>`) +
  `<w:style w:type="table" w:customStyle="1" w:styleId="Calculation"><w:name w:val="Таблица расчёта"/><w:basedOn w:val="TableNormal"/><w:qFormat/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="8" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="8" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>` +
  '</w:styles>';

/** Маркер это короткое тире, как в российских документах; вторая строка пункта начинается от поля */
function numbering(lists: number): string {
  const level = (id: number, format: string, mark: string) =>
    `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${mark}"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="1106"/></w:tabs><w:ind w:left="0" w:firstLine="709"/></w:pPr><w:rPr>${ROMAN}</w:rPr></w:lvl></w:abstractNum>`;
  const own = Array.from({ length: lists }, (_, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`);
  return `${HEAD}<w:numbering ${NS}>${level(0, 'bullet', '–')}${level(1, 'decimal', '%1.')}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${own.join('')}</w:numbering>`;
}

const SETTINGS =
  `${HEAD}<w:settings ${NS}><w:zoom w:percent="100"/><w:defaultTabStop w:val="709"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>` +
  '<m:mathPr><m:mathFont m:val="Cambria Math"/><m:brkBin m:val="before"/><m:brkBinSub m:val="--"/><m:smallFrac m:val="0"/><m:dispDef/><m:lMargin m:val="0"/><m:rMargin m:val="0"/><m:defJc m:val="centerGroup"/><m:wrapIndent m:val="1440"/><m:intLim m:val="subSup"/><m:naryLim m:val="undOvr"/></m:mathPr>' +
  `<w:themeFontLang w:val="${docLang()}"/><w:decimalSymbol w:val="${en() ? '.' : ','}"/><w:listSeparator w:val="${en() ? ',' : ';'}"/></w:settings>`;
