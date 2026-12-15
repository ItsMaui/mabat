// Shift-operator colors (board highlight). Mirrors backend/app/validation.py OPERATOR_COLORS.
export const OPERATOR_COLORS = [
  "#e03131", "#1971c2", "#2f9e44", "#f08c00", "#9c36b5", "#0c8599", "#e64980",
  "#66a80f", "#5f3dc4", "#fab005", "#364fc7", "#099268", "#a0522d", "#495057",
];

/** "#rrggbb" + alpha 0..1 -> rgba() */
export function tint(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** The palette color used by the fewest operators (palette order on ties). */
export function leastUsedColor(used: (string | null)[]): string {
  const count = (c: string) => used.filter((u) => u === c).length;
  return OPERATOR_COLORS.reduce((best, c) => (count(c) < count(best) ? c : best), OPERATOR_COLORS[0]);
}
