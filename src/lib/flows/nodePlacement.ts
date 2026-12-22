import { nodeSize } from "./layout";
import type { FlowNode, FlowPosition } from "./types";

type Size = { width: number; height: number };
type Bounds = FlowPosition & Size;

export function addedNodePosition(node: FlowNode, nodes: FlowNode[], measured: ReadonlyMap<string, Partial<Size> | undefined>): FlowPosition {
  const occupied = nodes.map((other) => {
    const estimate = nodeSize(other);
    const size = measured.get(other.id);
    return { ...other.position, width: size?.width ?? estimate.width, height: size?.height ?? estimate.height };
  });
  return freeNodePosition(node.position, nodeSize(node), occupied);
}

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
