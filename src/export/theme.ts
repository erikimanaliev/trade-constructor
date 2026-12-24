/** Цвета и шрифты выгрузок. Те же чернила, акцент и ряды, что на сайте. Записаны без решётки: так их ждут Excel и Word. */
export const INK = '26324A';
export const MUTED = '5A6782';
export const LINE = 'D5DAE4';
export const FOG = 'F5F1E8';
export const ACCENT = '3E588A';
export const MINT = 'E6EAF2';
/** Самая тёмная клетка тепловой карты: тёмные цифры на ней ещё читаются */
export const HEAT = 'A3B4D4';
/** Синим в финансовых моделях пишут исходные данные, чёрным формулы */
export const INPUT = '1F5FA8';
export const WARN = '855600';
export const STOP = 'B3261E';
/** «Прочие» и всё, что не главное на графике */
export const REST = 'A9B3C6';

/** Порядок важен: соседние цвета различимы при дальтонизме. Девятого цвета нет, остальное уходит в «Прочие». */
export const SERIES = ['3E588A', 'D13A43', '2F8A86', 'B98420', '8A5A9E', 'D9783C', '93A5C9', '5D7D3A'];

const fill = (c: string) => `<a:solidFill>${c}</a:solidFill>`;
const PH = '<a:schemeClr val="phClr"/>';

/** Тема документа: палитра и шрифты, которые Excel и Word предложат, когда человек начнёт править файл. */
export function themeXml(font: string): string {
  const rgb = (tag: string, c: string) => `<a:${tag}><a:srgbClr val="${c}"/></a:${tag}>`;
  const face = `<a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  const line = (w: number) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${fill(PH)}<a:prstDash val="solid"/></a:ln>`;
  const none = '<a:effectStyle><a:effectLst/></a:effectStyle>';
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Конструктор"><a:themeElements>` +
    `<a:clrScheme name="Конструктор">${rgb('dk1', INK)}${rgb('lt1', 'FFFFFF')}${rgb('dk2', ACCENT)}${rgb('lt2', FOG)}${SERIES.slice(0, 6).map((c, i) => rgb(`accent${i + 1}`, c)).join('')}${rgb('hlink', ACCENT)}${rgb('folHlink', MUTED)}</a:clrScheme>` +
    `<a:fontScheme name="Конструктор"><a:majorFont>${face}</a:majorFont><a:minorFont>${face}</a:minorFont></a:fontScheme>` +
    `<a:fmtScheme name="Конструктор"><a:fillStyleLst>${fill(PH).repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
    `<a:effectStyleLst>${none.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill(PH).repeat(3)}</a:bgFillStyleLst></a:fmtScheme>` +
    `</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`
  );
}
