import type { BlockField, BlockType, FieldFormat } from "./types";

/**
 * Which values may keep a history. A leaf module (types only) so the cleaning of stored tools, the Build editor and the
 * collecting of readings all ask the same question.
 */

/** The block types whose values can keep a history. A Number block tracks its one value; a Fields block each marked field; a Table each marked column. */
export function blockTakesTrack(type: BlockType): boolean {
  return type === "number" || type === "fields" || type === "table";
}

/** Formats whose value is not a quantity that rises and falls: tracking them would store dates, flags and addresses as numbers. */
const NOT_A_QUANTITY: readonly FieldFormat[] = ["date", "relative", "yes-no", "link"];

/**
 * Whether `track` may be set on a field of a block of this type. Not on a table made from a list (several values at once),
 * nor on a list joined into text, nor on a column that reads another call once per item.
 */
export function fieldCanTrack(type: BlockType, f: Pick<BlockField, "format" | "list" | "callId">): boolean {
  if (!blockTakesTrack(type) || NOT_A_QUANTITY.includes(f.format) || f.callId !== undefined) return false;
  const kind = f.list?.item?.kind;
  return kind !== "rows" && kind !== "all" && kind !== "each";
}
