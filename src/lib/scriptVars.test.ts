import { describe, expect, it } from "vitest";
import { applySendChanges, changeByHand, initScriptVars, startSend, undoByHand, type ScriptVarsState } from "./scriptVars";
import type { VarChange } from "./testing/types";

const set = (name: string, value: string): VarChange => ({ op: "set", name, value });
const unset = (name: string): VarChange => ({ op: "unset", name });
const byHand = (s: ScriptVarsState, change: Parameters<typeof changeByHand>[1]) => changeByHand(s, change).state;

describe("applySendChanges", () => {
  it("keeps the independent writes of two overlapping sends", () => {
    let s = initScriptVars({ seed: "0" });
    const first = startSend(s);
    const second = startSend(s);
    s = applySendChanges(s, first, [set("a", "1")]);
    s = applySendChanges(s, second, [set("b", "2")]);
    expect(s.vars).toEqual({ seed: "0", a: "1", b: "2" });
  });

  it("lets the last send to finish win per name, for sets and unsets", () => {
    let s = initScriptVars({ a: "0", b: "0" });
    const start = startSend(s);
    s = applySendChanges(s, start, [set("a", "later-starter"), set("b", "x")]);
    s = applySendChanges(s, start, [set("a", "last-finisher"), unset("b")]);
    expect(s.vars).toEqual({ a: "last-finisher" });
  });

  it("protects a manual set and unset made after the send started, only for those names", () => {
    let s = initScriptVars({ b: "0" });
    const start = startSend(s);
    s = byHand(s, set("a", "mine"));
    s = byHand(s, unset("b"));
    s = applySendChanges(s, start, [set("a", "script"), set("b", "script"), set("c", "script")]);
    expect(s.vars).toEqual({ a: "mine", c: "script" });
  });

  it("treats an unset by hand of a missing name as a change", () => {
    let s = initScriptVars({});
    const start = startSend(s);
    s = byHand(s, unset("a"));
    s = applySendChanges(s, start, [set("a", "script")]);
    expect(s.vars).toEqual({});
  });

  it("lets a send that started after a manual change overwrite it", () => {
    let s = byHand(initScriptVars({}), set("a", "mine"));
    s = applySendChanges(s, startSend(s), [set("a", "script")]);
    expect(s.vars).toEqual({ a: "script" });
  });

  it("drops every change of a send that started before Clear all", () => {
    let s = initScriptVars({ a: "0" });
    const start = startSend(s);
    s = byHand(s, { op: "clear" });
    s = applySendChanges(s, start, [set("a", "script"), set("new", "script")]);
    expect(s.vars).toEqual({});
    s = applySendChanges(s, startSend(s), [set("new", "script")]);
    expect(s.vars).toEqual({ new: "script" });
  });

  it("handles names that exist on Object.prototype", () => {
    let s = initScriptVars({});
    s = applySendChanges(s, startSend(s), [set("constructor", "1"), set("__proto__", "2")]);
    expect(Object.entries(s.vars)).toEqual([["constructor", "1"], ["__proto__", "2"]]);
  });

  it("does not change the state it was given", () => {
    const s = initScriptVars({ a: "0" });
    applySendChanges(s, startSend(s), [unset("a")]);
    byHand(s, { op: "clear" });
    expect(s).toEqual(initScriptVars({ a: "0" }));
  });
});

describe("undoByHand", () => {
  it("restores only the changed name and keeps later writes to others", () => {
    const r = changeByHand(initScriptVars({ a: "0" }), set("a", "mine"));
    let s = applySendChanges(r.state, startSend(r.state), [set("b", "script")]);
    s = undoByHand(s, r.undo);
    expect(s.vars).toEqual({ a: "0", b: "script" });
  });

  it("removes a name the change added, and brings back one it cleared", () => {
    const added = changeByHand(initScriptVars({}), set("a", "1"));
    expect(undoByHand(added.state, added.undo).vars).toEqual({});
    const removed = changeByHand(initScriptVars({ a: "0" }), unset("a"));
    expect(undoByHand(removed.state, removed.undo).vars).toEqual({ a: "0" });
  });

  it("brings back what Clear all removed and keeps names written since", () => {
    const r = changeByHand(initScriptVars({ a: "1", b: "2" }), { op: "clear" });
    let s = applySendChanges(r.state, startSend(r.state), [set("c", "3")]);
    s = undoByHand(s, r.undo);
    expect(s.vars).toEqual({ a: "1", b: "2", c: "3" });
  });

  it("counts as a manual change, so a send already running cannot overwrite the restored name", () => {
    const r = changeByHand(initScriptVars({ a: "0" }), set("a", "mine"));
    const start = startSend(r.state);
    let s = undoByHand(r.state, r.undo);
    s = applySendChanges(s, start, [set("a", "script")]);
    expect(s.vars).toEqual({ a: "0" });
  });
});
