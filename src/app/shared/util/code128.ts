/**
 * Code 128 (set B) as SVG bars, for shelf labels (X1). Set B covers printable ASCII (space to ~), which is
 * every item code. Each symbol is 11 modules wide (the stop symbol 13); quiet zones of 10 modules each side.
 */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232',
  '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122',
  '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311',
  '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113',
  '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422',
  '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111',
  '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121',
  '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
  '211214', '211232', '2331112',
];
const START_B = 104;
const STOP = 106;

/** The bar widths (alternating bar, space) of a value, start and check symbols included; null if it cannot be encoded. */
export function code128Widths(value: string): number[] | null {
  if (!value) return null;
  const codes: number[] = [START_B];
  for (const ch of value) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) return null;
    codes.push(c - 32);
  }
  let check = START_B;
  for (let i = 1; i < codes.length; i++) check += codes[i] * i;
  codes.push(check % 103, STOP);
  return codes.flatMap((c) => [...PATTERNS[c]].map(Number));
}

/** An SVG of the barcode, `height` px tall with `module` px per module (no text: the label prints it). */
export function code128Svg(value: string, height = 40, module = 1.5): string {
  const widths = code128Widths(value);
  if (!widths) return '';
  const quiet = 10;
  let x = quiet;
  const bars: string[] = [];
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push(`<rect x="${(x * module).toFixed(2)}" y="0" width="${(w * module).toFixed(2)}" height="${height}"/>`);
    x += w;
  });
  const total = (x + quiet) * module;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total.toFixed(2)}" height="${height}" viewBox="0 0 ${total.toFixed(2)} ${height}" role="img" aria-label="${value.replace(/[<>&"]/g, '')}"><g fill="#000">${bars.join('')}</g></svg>`;
}
