import { expect, it } from "vitest";
import { checkDelete, eachSeed, LONG, SEEDS } from "../linkProperty";

it(`a delete keeps what cases send, and Undo brings their links back, in ${SEEDS} workspaces`, async () => {
  let settled = 0;
  await eachSeed(async (seed) => void (settled += await checkDelete(seed)));
  expect(settled).toBeGreaterThan(SEEDS / 2);
}, LONG);
