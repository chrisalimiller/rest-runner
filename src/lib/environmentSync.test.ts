import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadEnvironments, saveEnvironments, type Environment } from "./environments";
import { EnvironmentCopy, mergeEnvironments } from "./environmentSync";

let full = false;
const data = new Map<string, string>();
beforeEach(() => {
  full = false;
  data.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new DOMException("full", "QuotaExceededError");
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  });
});

const v = (id: string, value: string, key = id) => ({ id, key, value, enabled: true });
const env = (id: string, vars: ReturnType<typeof v>[], name = id): Environment => ({ id, name, vars, color: "none", isProduction: false });
const stored = () => loadEnvironments().map((e) => `${e.name}: ${e.vars.map((x) => `${x.key}=${x.value}`).join(", ")}`);
const set = (list: Environment[], envId: string, varId: string, value: string) =>
  list.map((e) => (e.id === envId ? { ...e, vars: e.vars.map((x) => (x.id === varId ? { ...x, value } : x)) } : e));

/** Requests and Testing, each with its own copy, over the same stored Dev environment. */
function twoSections() {
  saveEnvironments([env("Dev", [v("host", "old"), v("user", "ann")])]);
  const requests = new EnvironmentCopy(), testing = new EnvironmentCopy();
  return { requests, testing, mine: requests.read(), theirs: testing.read() };
}

describe("a refused environment edit", () => {
  it("keeps an environment imported since, and its own edit", () => {
    const { requests, mine } = twoSections();
    full = true;
    const refused = requests.write(set(mine, "Dev", "host", "new"));
    expect(refused.saved).toBe(false);
    full = false;
    saveEnvironments([...loadEnvironments(), env("Imported", [v("region", "eu")])]);
    const retried = requests.write(refused.list);
    expect(retried.saved).toBe(true);
    expect(stored()).toEqual(["Dev: host=new, user=ann", "Imported: region=eu"]);
    expect(retried.list.map((e) => e.id)).toEqual(["Dev", "Imported"]);
  });

  it("keeps a value another section changed, through two refusals", () => {
    const { requests, testing, mine, theirs } = twoSections();
    full = true;
    let shown = requests.write(set(mine, "Dev", "host", "new")).list;
    full = false;
    testing.write(set(theirs, "Dev", "user", "bob"));
    full = true;
    shown = requests.write(shown).list;
    full = false;
    testing.write(set(testing.read(), "Dev", "user", "cat"));
    requests.write(shown);
    expect(stored()).toEqual(["Dev: host=new, user=cat"]);
  });

  it("is not undone by a section whose list is out of date", () => {
    const { requests, testing, mine, theirs } = twoSections();
    requests.write(set(mine, "Dev", "host", "new"));
    testing.write(set(theirs, "Dev", "user", "bob"));
    expect(stored()).toEqual(["Dev: host=new, user=bob"]);
  });
});

describe("mergeEnvironments", () => {
  const base = [env("a", [v("x", "1"), v("y", "2")]), env("b", [])];

  it("applies additions and removals by id", () => {
    const mine = [env("a", [v("x", "1"), v("z", "3")])];
    const theirs = [env("a", [v("x", "1"), v("y", "2"), v("w", "4")]), env("b", []), env("c", [])];
    expect(mergeEnvironments(base, mine, theirs)).toEqual([env("a", [v("x", "1"), v("z", "3"), v("w", "4")]), env("c", [])]);
  });

  it("merges fields one by one, and the screen wins where both changed", () => {
    const mine = [{ ...base[0], name: "mine", isProduction: true }, base[1]];
    const theirs = [{ ...base[0], name: "theirs", color: "red" as const }, base[1]];
    expect(mergeEnvironments(base, mine, theirs)[0]).toMatchObject({ name: "mine", isProduction: true, color: "red" });
  });

  it("keeps something edited here that was removed there", () => {
    const mine = [set(base, "a", "y", "edited")[0], { ...base[1], name: "renamed" }];
    expect(mergeEnvironments(base, mine, [env("a", [v("x", "1")])])).toEqual(mine);
  });

  it("returns the list on screen untouched when nothing else changed, order included", () => {
    const mine = [base[1], base[0]];
    expect(mergeEnvironments(base, mine, structuredClone(base))).toBe(mine);
  });
});
