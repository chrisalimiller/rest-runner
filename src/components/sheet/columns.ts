import type { CaptureColumn } from "../../lib/capture";
import type { PickedColumn } from "../../lib/sheet/view";

/** What the grid shows from left to right: the values that are sent, the facts of the answer, the picked values, and what the check said. `label` is the name to show: a secret in `name` is masked in it. */
export type GridColumn =
  | { kind: "cell"; key: string; name: string; label: string; width: number; saved: boolean; used: boolean }
  | { kind: "status" | "ms" | "check"; key: string; name: string; label: string; width: number }
  | { kind: "pick"; key: PickedColumn; name: string; label: string; width: number; column: CaptureColumn };

/** The row numbers. */
export const NUMBER_WIDTH = 60;
export const STATUS_WIDTH = 92;
export const TIME_WIDTH = 86;
export const PICK_WIDTH = 170;
export const CHECK_WIDTH = 250;

const CHAR = 7.9;
/** Wide enough for the name with its braces and its menu, and for the values, within limits: a long value is cut and can be read in its cell. */
export const widthFor = (name: string, chars: number): number => Math.round(Math.min(280, Math.max(120, (name.length + 4) * CHAR + 62, chars * CHAR + 30)));

/** The cells that stay in view when the sheet scrolls sideways: the first column, the status and the time. */
export const sticky = (column: number, cells: number): string => (column === 0 && cells > 0 ? " rs-first" : column === cells ? " rs-status" : column === cells + 1 ? " rs-time" : "");
