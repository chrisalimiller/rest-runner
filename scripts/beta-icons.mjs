// Rebuilds the beta's app icons: the tile from brand/ with the mark moved up and a BETA label under it.
// Run from the repo root: node scripts/beta-icons.mjs
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Drawn as strokes, so the label does not depend on an installed font. Each letter is 110 wide and 130 tall.
const LETTERS = {
  B: "M0 0V130M0 0H65C115 0 115 62 65 62H0M65 62C125 62 125 130 65 130H0",
  E: "M100 0H0V130H100M0 62H85",
  T: "M0 0H110M55 0V130",
  A: "M0 130L55 0L110 130M22 85H88",
};
const letters = [..."BETA"].map((c, i) => `<path transform="translate(${232 + i * 150} 750)" d="${LETTERS[c]}"/>`).join("");
const LABEL = `<rect x="142" y="700" width="740" height="230" rx="115" fill="#8957e5"/><g fill="none" stroke="#ffffff" stroke-width="34" stroke-linecap="round" stroke-linejoin="round">${letters}</g>`;

function beta(name) {
  const source = readFileSync(`brand/${name}.svg`, "utf8");
  const mark = '<svg x="112" y="212" width="800" height="600"';
  // The end of the mark's own <svg>.
  const end = /(<circle [^>]*\/><\/svg>)/;
  if (!source.includes(mark) || !end.test(source)) throw new Error(`brand/${name}.svg no longer has the expected shape.`);
  // The label goes after the mark, inside the same group as the tile (the macOS tile is scaled down).
  const svg = source.replace(end, `$1${LABEL}`).replace(mark, '<svg x="112" y="100" width="800" height="600"');
  const out = `brand/${name.replace("app-icon", "app-icon-beta")}.svg`;
  writeFileSync(out, svg);
  return out;
}

function icons(svg) {
  const dir = mkdtempSync(join(tmpdir(), "beta-icons-"));
  execFileSync(process.execPath, ["node_modules/@tauri-apps/cli/tauri.js", "icon", svg, "-o", dir], { stdio: "inherit" });
  return dir;
}

const windows = icons(beta("app-icon"));
const mac = icons(beta("app-icon-macos"));
for (const file of ["32x32.png", "128x128.png", "128x128@2x.png", "icon.png", "icon.ico"]) copyFileSync(join(windows, file), `src-tauri/icons/${file}`);
copyFileSync(join(mac, "icon.icns"), "src-tauri/icons/icon.icns");
for (const dir of [windows, mac]) rmSync(dir, { recursive: true, force: true });
