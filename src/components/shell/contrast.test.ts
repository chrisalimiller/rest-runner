import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const styles = read("src/styles.css");
const layout = read("src/layout.css");
const shell = read("src/components/shell/shell.css");

type Rgb = number[];
const vars = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const blockAfter = (selector: string) => {
  const from = styles.indexOf(`${selector} {`);
  return styles.slice(from, styles.indexOf("\n}", from));
};
const dark = vars(blockAfter(":root"));
const light = { ...dark, ...vars(blockAfter(':root[data-theme="light"]')) };
const systemLight = { ...dark, ...vars(blockAfter(':root:not([data-theme="dark"])')) };

const hex = (value: string): Rgb => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
const mix = (top: string, alpha: number, under: string): Rgb => hex(top).map((v, i) => v * alpha + hex(under)[i] * (1 - alpha));
const rgba = (value: string, under: string): Rgb => {
  const [r, g, b, a] = value.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((v, i) => v * a + hex(under)[i] * (1 - a));
};
function ratio(fg: Rgb, bg: Rgb): number {
  const luminance = (c: Rgb) => {
    const [r, g, b] = c.map((v) => (Math.round(v) / 255 <= 0.04045 ? Math.round(v) / 255 / 12.92 : ((Math.round(v) / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

/** The percentage a `color-mix(... N%, transparent)` rule in layout.css tints with. */
const tint = (selector: string) => {
  const rule = layout.slice(layout.indexOf(`${selector} {`));
  return Number(/color-mix\(in srgb, var\(--[\w-]+\) (\d+)%/.exec(rule)![1]) / 100;
};

/** The pairs from the UI review that sit on a tinted ground, all in the light theme. */
const lightPairs: [string, (t: Record<string, string>) => [Rgb, Rgb]][] = [
  ["500 status code", (t) => [hex(t.bad), mix(t.bad, tint(".status-tile.tint-bad"), t["bg-inset"])]],
  ["Flows report link", (t) => [hex(t["accent-fg"]), rgba(t["bad-subtle"], t["bg-inset"])]],
  ["GET method in the URL bar", (t) => [hex(t.get), mix(t.get, tint(".url-bar .method-select.m-get"), t["bg-inset"])]],
  ["placeholder chip", (t) => [hex(t["placeholder-fg"]), rgba(t["placeholder-bg"], t["bg-inset"])]],
  ["Viewing tag", (t) => [hex(t.warn), mix(t.warn, tint(".viewing-tag"), t["bg-inset"])]],
];

describe("text contrast is at least 4.5:1", () => {
  it.each(lightPairs)("%s, light", (_name, pair) => {
    expect(ratio(...pair(light))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(...pair(systemLight))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(lightPairs)("%s, dark still passes", (_name, pair) => {
    expect(ratio(...pair(dark))).toBeGreaterThanOrEqual(4.5);
  });

  it("selected segment in the environment editor, both themes", () => {
    const rule = /\.dlg-seg\[role="radiogroup"\] button\.on \{([^}]*)\}/.exec(shell)?.[1] ?? "";
    const bg = /background: var\(--([\w-]+)\)/.exec(rule)?.[1] ?? "accent";
    const fg = /(?<![\w-])color: var\(--([\w-]+)\)/.exec(rule)?.[1] ?? "text-on-accent";
    for (const theme of [dark, light, systemLight]) expect(ratio(hex(theme[fg]), hex(theme[bg]))).toBeGreaterThanOrEqual(4.5);
  });

  it("an OK status on its own tint, on the darkest grounds it sits on, light", () => {
    // 20% is the strongest tint the app puts under --ok (the status bar badge); 14% is --ok-subtle.
    for (const theme of [light, systemLight])
      for (const [alpha, under] of [[0.2, "bg-inset"], [0.14, "bg-inset"], [0.14, "btn-hover"], [0.12, "bg-inset"]] as const)
        expect(ratio(hex(theme.ok), mix(theme.ok, alpha, theme[under])), `${alpha} on ${under}`).toBeGreaterThanOrEqual(4.5);
  });

  it("more contrast: secondary text reaches 7:1 in both themes, and both light blocks agree", () => {
    const from = styles.indexOf("@media (prefers-contrast: more) {");
    const block = (selector: string, start: number) => vars(styles.slice(styles.indexOf(`${selector} {`, start), styles.indexOf("\n  }", styles.indexOf(`${selector} {`, start))));
    const moreDark = { ...dark, ...block(":root", from) };
    const lightValues = block(':root[data-theme="light"]', from);
    expect(block(':root:not([data-theme="dark"])', from)).toEqual(lightValues);
    for (const theme of [moreDark, { ...light, ...lightValues }])
      for (const fg of ["muted", "faint", "other"])
        for (const bg of ["bg", "bg-soft", "bg-inset"]) expect(ratio(hex(theme[fg]), hex(theme[bg])), `${fg} on ${bg}`).toBeGreaterThanOrEqual(7);
  });

  it("shortcut hint on Save is not faded", () => {
    const rule = /\.unsaved-bar \.kbd-hint \{([^}]*)\}/.exec(layout)![1];
    expect(rule).not.toContain("opacity");
  });
});
