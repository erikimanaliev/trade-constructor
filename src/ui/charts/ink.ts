const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Синий или кремовый текст на цветной клетке: что контрастнее. */
export const apcaInk = (fill: string) => (lum(fill) > 0.3 ? '#0a2fb8' : '#f5f1e8');
