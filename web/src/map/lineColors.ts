/** The colours Renfe gives to the lines. */
const COLORS: Record<string, string> = {
  C1: "#75b6e0", C2: "#00943d", C3: "#952585", C4: "#2c2a86", C5: "#fecb00", C7: "#e5202a", C8: "#868584", C9: "#ee7f00", C10: "#bccf00",
};
export const INK = "#2e2016";
const PAPER = "#fffdf7";

/** The C4a and the C4b share theirs. */
export const lineColor = (line: string): string => COLORS[line.replace(/[ab]$/, "")] ?? INK;

const light = (color: string): number =>
  [1, 3, 5].map((i) => (parseInt(color.slice(i, i + 2), 16) / 255) ** 2.2).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

/** Ink over the light colours, up to the grey of the C8, and paper over the rest (design.md). */
export const textOn = (color: string): string => (light(color) > 0.23 ? INK : PAPER);
