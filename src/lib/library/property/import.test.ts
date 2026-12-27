import { it } from "vitest";
import { checkImport, eachSeed, LONG, SEEDS } from "../linkProperty";

it(`an imported workspace sends what it sent where it came from, in ${SEEDS} pairs`, () => eachSeed(checkImport), LONG);
