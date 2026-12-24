/** Цвета и шрифты выгрузок. Те же чернила, акцент и ряды, что на сайте. Записаны без решётки: так их ждут Excel и Word. */
export const INK = '1A1A1A';
export const MUTED = '696969';
export const LINE = 'E5E5E5';
export const FOG = 'F5F5F5';
export const ACCENT = 'D63A06';
export const MINT = 'FDECE5';
/** Самая тёмная клетка тепловой карты: чёрные цифры на ней ещё читаются */
export const HEAT = 'F29A78';
/** Синим в финансовых моделях пишут исходные данные, чёрным формулы */
export const INPUT = '1F5FA8';
export const WARN = '855600';
export const STOP = 'B3261E';
/** «Прочие» и всё, что не главное на графике */
export const REST = 'B4B4B4';

/** Порядок важен: соседние цвета различимы при дальтонизме. Девятого цвета нет, остальное уходит в «Прочие». */
export const SERIES = ['D63A06', '2A7BD1', 'C99200', '7D4A96', '1B9FB5', 'D9548F', '4A7A2C', '5B6FD6'];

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
