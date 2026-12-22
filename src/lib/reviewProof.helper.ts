import { requestNode, type Collection } from "./collections";
import type { RequestDef } from "./types";
export const collectionWith = (defs: RequestDef[]): Collection[] => [{ id: "c", name: "C", items: defs.map((d) => requestNode(d)) }];
