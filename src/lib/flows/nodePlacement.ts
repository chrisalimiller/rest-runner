import type { FlowPosition } from "./types";

type Size = { width: number; height: number };
type Bounds = FlowPosition & Size;

export function freeNodePosition(position: FlowPosition, size: Size, occupied: Bounds[]): FlowPosition {
  const x = Math.round(position.x);
  let y = Math.round(position.y);
  const gap = 12;
  const lane = occupied.filter((box) => x < box.x + box.width + gap && x + size.width + gap > box.x)
    .sort((a, b) => a.y - b.y);
  for (const box of lane) {
    if (y + size.height + gap <= box.y) break;
    if (y < box.y + box.height + gap) y = Math.ceil(box.y + box.height + gap);
  }
  return { x, y };
}
