import { expect, it } from "vitest";
import { REQUEST_PARTS } from "../../testing/requestSame";
import { checkMigration, checkRealScripts, eachSeed, LONG, migrationHolds, SEEDS } from "../linkProperty";

it(`migrated cases send the same, in ${SEEDS} workspaces`, async () => {
  const kinds: Record<string, number> = {};
  await eachSeed((seed) => checkMigration(seed, kinds));
  expect(Math.min(kinds.own, kinds.linked, kinds.overrides)).toBeGreaterThan(SEEDS / 2);
}, LONG);

it("migrated cases send the same with the real script sandbox", async () => {
  for (let seed = 1; seed <= 200; seed++) await checkRealScripts(seed);
}, LONG);

it.each([...REQUEST_PARTS])("notices when the comparison forgets %s", async (part) => {
  const all = [...REQUEST_PARTS];
  REQUEST_PARTS.splice(REQUEST_PARTS.indexOf(part), 1);
  try {
    for (let seed = 1; seed <= SEEDS; seed++) if (!(await migrationHolds(seed))) return;
  } finally {
    REQUEST_PARTS.splice(0, REQUEST_PARTS.length, ...all);
  }
  throw new Error(`${SEEDS} workspaces did not notice that ${part} is ignored`);
}, LONG);
