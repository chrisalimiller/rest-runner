/**
 * The six series colours of a chart, one set per theme. The app's stylesheet (the --chart-N tokens in styles.css) and the page
 * "Save as HTML" writes both use these; chartPalette.test.ts keeps the stylesheet in step and checks each colour can be seen
 * against the block's background (at least 4.5:1, so they read as text too: a legend name, a value in a tooltip).
 */

export const CHART_PALETTE = {
  /** On the dark block background (#161b22). */
  dark: ["#58a6ff", "#ffa657", "#3fb950", "#bc8cff", "#f778ba", "#e3b341"],
  /** On the light "Mist" block background (#f2f5f8). */
  light: ["#1f5fd0", "#a85200", "#176a30", "#6f3fc9", "#b0286f", "#8a6a00"],
} as const;

export const CHART_SURFACE = { dark: "#161b22", light: "#f2f5f8" } as const;

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** The WCAG contrast ratio of two #rrggbb colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The custom properties for one theme: --chart-1 to --chart-6. */
export function paletteVars(theme: keyof typeof CHART_PALETTE): string {
  return CHART_PALETTE[theme].map((c, i) => `--chart-${i + 1}:${c};`).join(" ");
}
