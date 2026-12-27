import { it } from "vitest";
import { checkOwnFiles, eachSeed, LONG, SEEDS } from "../linkProperty";

it(`an imported suites, flows or tools file sends what it sent where it came from, in ${SEEDS} pairs`, () => eachSeed(checkOwnFiles), LONG);
