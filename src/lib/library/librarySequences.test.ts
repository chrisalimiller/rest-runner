import { afterEach, expect, it, vi } from "vitest";
import { COLLECTIONS_KEY, insertAt, listRequests, move, removeWithRestore, rename, requestNode, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { newFlow, newNode } from "../flows/flows";
import { commitImport, draftsReplacedBy } from "../importCommit";
import { defaultChoice, scanText } from "../importFlow";
import { planInsert, planSave } from "../requestSaves";
import { TABS_KEY } from "../redactStorage";
import { save } from "../storage";
import { requestFinder, resolveCase } from "../testing/caseRequest";
import { newSuite, newTestCase } from "../testing/suites";
import { newCall, newTool } from "../tools/tools";
import { setDraft, startTools, toolViews } from "../tools/toolView";
import type { RequestDef } from "../types";
import { toWorkspaceFile } from "../workspace";
import { createItem, deleteItem, duplicateItem, renameItem } from "./itemActions";
import { createLibraryStore, libraryStore, setOpenProject, type LibraryState } from "./libraryStore";
import { rng } from "./linkTestHelper";
import { settleLinks, undoOfDelete } from "./links";
import { findItem, hasItem, isTabUnsaved, tabHomes, tabName } from "./openTabs";
import { changeProjectName, createProject, deleteProject, moveToProject, splitIntoProject } from "./projectActions";
import { bringBackItem, closeTab, displayOrder, dropGoneItems, duplicateTab, fitTabs, isRequestTab, loadTabs, openInTab, openItemTab, pin, promote, reopenClosed, unpin, updateTabDef, type ItemKind, type OpenTab, type TabsState } from "./tabs";

type Kind = "request" | ItemKind;
type Entry = {
  id: string;
  kind: Kind;
  name: string;
  home: string;
  text?: string;
  description?: string;
  link?: string;
  detached?: string;
  reference?: string;
};
type Tab = { item: string; name?: string; text?: string; pinned: boolean; preview: boolean };
type Closed = Tab & { dirty: boolean };
type Undo = { label: string; app: () => void; model: () => void };
const kinds = ["request", "suite", "flow", "tool"] as const;
const lists = { suite: "suites", flow: "flows", tool: "tools" } as const;
const base = "project-base";
const request = (id: string, name = id, url = `https://example.test/${id}`) => ({ ...newRequest(), id, name, url });
const dest = (collectionId: string) => ({ collectionId, folderId: null });
const collection = (id: string, ...defs: RequestDef[]): Collection => ({ id, name: id, projectId: base, items: defs.map((def) => requestNode(def)) });
const plainTab = (item: string): Tab => ({ item, pinned: false, preview: false });
const emptyState = (): TabsState => ({ tabs: [], closed: [], activeId: "" });

function memoryDisk() {
  const data = new Map<string, string>();
  const disk = { data, refuse: (_key: string, _text: string) => false, refusals: 0 };
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => void data.delete(key),
    setItem: (key: string, text: string) => {
      if (disk.refuse(key, text)) {
        disk.refusals++;
        throw new Error("full");
      }
      data.set(key, text);
    },
  });
  return disk;
}

afterEach(() => vi.unstubAllGlobals());

const commands = [
  "open", "preview", "pin", "close", "reopen", "type", "save", "copy",
  "tool draft", "create", "rename", "duplicate", "delete", "move",
  "new project", "rename project", "split", "delete project", "import", "undo", "reload",
] as const;
type Step = { action: typeof commands[number]; target: number; full?: boolean };

class Session {
  readonly disk = memoryDisk();
  readonly projects = new Map([[base, "Base"]]);
  readonly collections = new Map([["left", base], ["right", base]]);
  readonly entries = new Map<string, Entry>([
    ["alpha", { id: "alpha", kind: "request", name: "alpha", home: "left", text: "https://example.test/alpha" }],
    ["beta", { id: "beta", kind: "request", name: "beta", home: "right", text: "https://example.test/beta" }],
    ["suite", { id: "suite", kind: "suite", name: "Checks", home: base, description: "suite notes", link: "alpha" }],
    ["flow", { id: "flow", kind: "flow", name: "Steps", home: base, description: "flow notes", reference: "alpha" }],
    ["tool", { id: "tool", kind: "tool", name: "Lookup", home: base, description: "tool notes", reference: "beta" }],
  ]);
  readonly drafts = new Map<string, string>();
  readonly notices: Undo[] = [];
  readonly expire: (() => void)[] = [];
  tabs: Tab[] = [];
  closed: Closed[] = [];
  active = "";
  app = emptyState();
  serial = 0;
  reloads = 0;
  readonly stop: () => void;

  constructor() {
    setOpenProject(null);
    const flowStep = newNode("run-request");
    if (flowStep.type !== "run-request") throw new Error("expected a request step");
    libraryStore.update(() => ({
      projects: [{ id: base, name: "Base" }],
      collections: [collection("left", request("alpha")), collection("right", request("beta"))],
      suites: [{
        ...newSuite("Checks"), id: "suite", projectId: base, description: "suite notes",
        cases: [{ ...newTestCase(), id: "case", request: { kind: "linked", requestId: "alpha", overrides: { method: "POST" } } }],
      }],
      flows: [{ ...newFlow("Steps"), id: "flow", projectId: base, description: "flow notes", nodes: [{ ...flowStep, requestId: "alpha" }] }],
      tools: [{ ...newTool("Lookup"), id: "tool", projectId: base, description: "tool notes", calls: [newCall("beta", "Read")] }],
    }));
    for (const list of ["projects", "collections", "suites", "flows", "tools"] as const) libraryStore.store(list);
    this.stop = startTools(() => {});
    this.open(this.entries.get("beta")!);
    this.app = pin(this.app, this.appTab("beta").id);
    this.tabs[0].pinned = true;
  }

  dispose() {
    this.stop();
    for (const id of this.drafts.keys()) setDraft(id, null);
    for (const end of this.expire) end();
  }

  write(change: (cols: Collection[]) => Collection[], atomic = true) {
    return libraryStore.update((now) => ({ ...now, collections: change(now.collections) }), { onlyIfStored: atomic }).stored;
  }

  order() {
    return displayOrder(this.app.tabs, tabHomes());
  }

  modelOrder(deleting?: Entry) {
    const groups = new Map<string, string[]>();
    for (const tab of this.tabs.filter((t) => !t.pinned)) {
      const entry = this.entries.get(tab.item);
      const key = entry === deleting && deleting ? `${deleting.kind}/` : !entry ? "" : entry.kind === "request" ? entry.home : `${entry.kind}/${entry.home}`;
      groups.set(key, [...groups.get(key) ?? [], tab.item]);
    }
    return [...this.tabs.filter((t) => t.pinned).map((t) => t.item),
      ...[...groups].filter(([key]) => key).flatMap(([, ids]) => ids), ...groups.get("") ?? []];
  }

  modelOpen(entry: Entry, preview: boolean) {
    const existing = this.tabs.find((t) => t.item === entry.id);
    if (existing) existing.preview &&= preview;
    else {
      const next = { ...plainTab(entry.id), preview, ...(entry.kind === "request" ? { name: entry.name, text: entry.text } : {}) };
      const oldPreview = preview ? this.tabs.findIndex((t) => t.preview) : -1;
      const active = this.tabs.findIndex((t) => t.item === this.active);
      const slot = active < 0 || this.tabs[active].pinned ? this.tabs.length : active + 1;
      const old = this.tabs[oldPreview];
      const saved = old && this.entries.get(old.item);
      const hasDraft = old?.text !== undefined && (old.text !== saved?.text || old.name !== saved?.name);
      if (old && !hasDraft) this.tabs.splice(oldPreview, 1, next);
      else {
        if (old) old.preview = false;
        this.tabs.splice(slot, 0, next);
      }
      if (entry.kind !== "request") this.closed = this.closed.filter((t) => t.item !== entry.id);
    }
    this.active = entry.id;
  }

  open(entry: Entry, preview = false) {
    const now = libraryStore.get();
    const hasWork = (t: OpenTab) => isTabUnsaved(t, now.collections);
    const options = { preview, hasWork, mayReplaceBlank: () => true };
    if (entry.kind === "request") {
      const def = listRequests(now.collections).find((r) => r.request.id === entry.id)!.request;
      this.app = openInTab(this.app, def, options);
    } else this.app = openItemTab(this.app, entry.kind, entry.id, options);
    this.modelOpen(entry, preview);
  }

  appTab(item: string) {
    return this.app.tabs.find((t) => (t.def?.id ?? (!isRequestTab(t) && t.itemId)) === item)!;
  }

  modelDrop(item: string, deleting?: Entry) {
    const order = this.modelOrder(deleting);
    const at = order.indexOf(item);
    this.tabs = this.tabs.filter((t) => t.item !== item);
    if (this.active === item) this.active = order[at + 1] ?? order[at - 1] ?? "";
  }

  modelUnlink(id: string, url: string) {
    for (const s of this.entries.values()) if (s.link === id && s.detached === undefined) s.detached = url;
  }

  modelRelink(id: string) {
    for (const s of this.entries.values()) if (s.link === id) delete s.detached;
  }

  async step({ action, target, full }: Step) {
    const mark = String(++this.serial);
    const pick = <T,>(xs: Iterable<T>) => {
      const values = [...xs];
      return values[target % values.length] as T | undefined;
    };
    const entry = pick(this.entries.values());
    const tab = pick(this.tabs);
    const project = pick(this.projects.keys());
    const other = (home: string) => pick([...this.projects.keys()].filter((id) => id !== home));
    const addUndo = (label: string, app: () => void, model: () => void) => this.notices.push({ label, app, model });
    const now = libraryStore.get();
    const dirty = (t: OpenTab) => isTabUnsaved(t, libraryStore.get().collections);
    const refused = this.disk.refusals;
    try {
      switch (action) {
        case "open":
        case "preview":
          if (!entry) return false;
          this.open(entry, action === "preview");
          break;
        case "pin": {
          if (!tab || tab.item === "beta") return false;
          const id = this.appTab(tab.item).id;
          this.app = tab.pinned ? unpin(this.app, id) : pin(this.app, id);
          this.tabs = this.tabs.filter((t) => t !== tab);
          tab.pinned = !tab.pinned;
          tab.preview = false;
          this.tabs.splice(this.tabs.filter((t) => t.pinned).length, 0, tab);
          break;
        }
        case "close": {
          if (!tab || tab.pinned || this.drafts.has(tab.item)) return false;
          const saved = this.entries.get(tab.item);
          const wasDirty = tab.text !== undefined && (!saved || saved.name !== tab.name || saved.text !== tab.text);
          this.app = closeTab(this.app, this.appTab(tab.item).id, this.order(), dirty);
          this.modelDrop(tab.item);
          this.closed.unshift({ ...tab, dirty: wasDirty });
          let cleanCount = 0;
          let dirtyCount = 0;
          this.closed = this.closed.filter((t) => (t.dirty ? ++dirtyCount : ++cleanCount) <= 10);
          break;
        }
        case "reopen": {
          const closed = this.closed[0];
          if (!closed) return false;
          const open = this.tabs.find((t) => t.item === closed.item);
          this.app = reopenClosed(this.app);
          this.closed.shift();
          if (open && closed.dirty && (open.text !== closed.text || open.name !== closed.name)) {
            // Its edits come back as a request of their own.
            const { dirty: _, ...back } = closed;
            const own = this.app.tabs.find((t) => t.id === this.app.activeId)!;
            if (!isRequestTab(own)) throw new Error("a draft came back as another kind");
            expect(this.tabs.map((t) => t.item), "a new id").not.toContain(own.def.id);
            this.tabs.push({ ...back, item: own.def.id, preview: false });
            this.active = own.def.id;
            break;
          }
          if (!open) {
            const { dirty: _, ...back } = closed;
            this.tabs.push({ ...back, preview: false });
          }
          this.active = closed.item;
          break;
        }
        case "type": {
          if (tab?.text === undefined) return false;
          tab.text = `https://example.test/typed-${mark}`;
          tab.preview = false;
          this.app = updateTabDef(this.app, this.appTab(tab.item).id, { url: tab.text });
          break;
        }
        case "save":
        case "copy": {
          if (tab?.text === undefined) return false;
          const source = this.appTab(tab.item);
          if (!isRequestTab(source)) throw new Error("request tab changed kind");
          const saved = this.entries.get(tab.item);
          if (full && (action === "copy" || !saved)) return false;
          if (full) this.disk.refuse = (key) => key === COLLECTIONS_KEY;
          if (action === "copy") this.app = duplicateTab(this.app, source.id);
          const editor = this.app.tabs.find((t) => t.id === (action === "copy" ? this.app.activeId : source.id))!;
          if (!isRequestTab(editor)) throw new Error("copy changed kind");
          const home = saved?.home ?? "left";
          const plan = action === "copy" || !saved
            ? planInsert(now.collections, { dest: dest(home) }, [requestNode(editor.def)])
            : planSave(now.collections, now.collections, editor.def);
          if ("gone" in plan) throw new Error(String(plan.gone));
          const stored = this.write(() => plan.next);
          expect(stored, "save accepted").toBe(!full);
          if (!stored) break;
          const copy = action === "copy";
          const id = copy ? editor.def.id : tab.item;
          const name = copy ? `${tab.name} copy` : tab.name!;
          this.entries.set(id, { id, name, kind: "request", home, text: tab.text });
          if (copy) {
            this.tabs.splice(this.tabs.indexOf(tab) + 1, 0, { ...plainTab(id), name, text: tab.text });
            this.active = id;
          }
          break;
        }
        case "tool draft": {
          if (entry?.kind !== "tool") return false;
          this.open(entry);
          const text = `draft ${mark}`;
          setDraft(entry.id, { ...now.tools.find((t) => t.id === entry.id)!, description: text });
          this.drafts.set(entry.id, text);
          break;
        }
        case "create": {
          const kind = kinds[target % kinds.length];
          const home = project ?? base;
          if (kind === "request") {
            const id = `request-${mark}`;
            const def = request(id);
            this.write((cols) => insertAt(cols, dest("left"), [requestNode(def)]));
            const made: Entry = { id, kind, name: id, home: "left", text: `https://example.test/${id}` };
            this.entries.set(id, made);
            this.open(made);
          } else {
            const id = createItem(kind, home);
            const name = { suite: "New test suite", flow: "New flow", tool: "New tool" }[kind];
            const made = { id, kind, name, home };
            this.entries.set(id, made);
            this.open(made);
          }
          break;
        }
        case "rename": {
          if (!entry) return false;
          const name = `Renamed ${mark}`;
          if (entry.kind === "request") {
            this.write((cols) => rename(cols, entry.id, name));
            this.app = { ...this.app, tabs: this.app.tabs.map((t) => t.def?.id === entry.id ? { ...t, def: { ...t.def, name } } : t) };
            const open = this.tabs.find((t) => t.item === entry.id);
            if (open) open.name = name;
          } else {
            renameItem(entry.kind, entry.id, name);
            if (this.appTab(entry.id)?.preview) this.app = promote(this.app, this.appTab(entry.id).id);
            const open = this.tabs.find((t) => t.item === entry.id);
            if (open) open.preview = false;
          }
          entry.name = name;
          break;
        }
        case "duplicate": {
          if (entry?.kind !== "suite" && entry?.kind !== "flow") return false;
          const id = duplicateItem(entry.kind, entry.id)!;
          const copy = { ...entry, id, name: `${entry.name} copy` };
          this.entries.set(id, copy);
          this.open(copy);
          break;
        }
        case "delete": {
          if (!entry || entry.id === "beta" || this.drafts.has(entry.id)) return false;
          const { id, kind, home } = entry;
          if (kind === "request") {
            const taken = removeWithRestore(now.collections, id)!;
            const links = undoOfDelete(settleLinks(now.collections, taken.collections, now.suites).settled);
            this.expire.push(links.end);
            this.write(() => taken.collections);
            this.modelUnlink(id, entry.text!);
            addUndo("delete request", () => {
              libraryStore.update((state) => {
                const next = { ...state, collections: taken.restore(state.collections) };
                return { ...next, suites: links.relink(state, next) };
              });
            }, () => {
              if (!this.entries.has(id)) this.entries.set(id, entry);
              this.modelRelink(id);
            });
          } else {
            const linkedUrl = entry.link ? this.entries.get(entry.link)?.text ?? entry.detached : undefined;
            const open = this.tabs.find((t) => t.item === id);
            if (open) this.modelDrop(id, entry);
            this.closed = this.closed.filter((t) => t.item !== id);
            const active = this.app.activeId;
            const was = this.appTab(id);
            const deleted = deleteItem(kind, id)!;
            this.app = dropGoneItems(this.app, hasItem, this.order());
            if (deleted.onExpire && kind === "suite") this.expire.push(deleted.onExpire);
            const returnOnScreen = was?.id === active;
            addUndo("delete item", () => {
              deleted.onUndo!();
              if (was && !isRequestTab(was) && findItem(kind, id)) this.app = bringBackItem(this.app, was, returnOnScreen, () => true);
            }, () => {
              if (!this.projects.has(home)) entry.home = this.projects.keys().next().value!;
              this.entries.set(id, entry);
              if (entry.link) {
                const source = this.entries.get(entry.link);
                if (source) delete entry.detached;
                else entry.detached ??= linkedUrl!;
              }
              if (open) {
                const back = this.active;
                this.modelOpen(entry, false);
                if (open.pinned) {
                  const again = this.tabs.find((t) => t.item === id)!;
                  this.tabs = this.tabs.filter((t) => t !== again);
                  this.tabs.splice(this.tabs.filter((t) => t.pinned).length, 0, { ...again, pinned: true });
                }
                if (!returnOnScreen && back) this.active = back;
              }
            });
          }
          this.entries.delete(id);
          break;
        }
        case "move": {
          if (!entry) return false;
          const from = entry.home;
          if (entry.kind === "request") {
            const to = from === "left" ? "right" : "left";
            this.write((cols) => move(cols, entry.id, dest(to)));
            entry.home = to;
          } else {
            const to = other(from);
            if (!to) return false;
            const kind = entry.kind;
            if (full) this.disk.refuse = (key) => key === `rest-runner.${kind === "suite" ? "test-suites" : lists[kind]}`;
            const said = moveToProject(lists[kind], entry.id, to);
            if (full) {
              expect(said?.message).toMatch(/storage is full/);
              break;
            }
            expect(said?.onUndo).toBeTypeOf("function");
            entry.home = to;
            this.promoteItem(entry.id);
            addUndo("move item", () => {
              said!.onUndo!();
              if (this.projects.has(from) && this.entries.has(entry.id)) this.promoteApp(entry.id);
            }, () => {
              const current = this.entries.get(entry.id);
              if (current && this.projects.has(from)) {
                current.home = from;
                this.promoteModel(entry.id);
              }
            });
          }
          break;
        }
        case "new project": {
          const name = `Project ${mark}`;
          if (full) this.disk.refuse = (key) => key === "rest-runner.projects";
          const { project: made, said } = createProject(name);
          if (full) expect(said?.message).toMatch(/storage is full/);
          else this.projects.set(made!.id, name);
          break;
        }
        case "rename project": {
          if (!project) return false;
          const name = `Project renamed ${mark}`;
          expect(changeProjectName(project, name)).toBeNull();
          this.projects.set(project, name);
          break;
        }
        case "split": {
          const id = pick(["left", "right"])!;
          const home = this.collections.get(id)!;
          const { project: made, said } = splitIntoProject(id);
          this.projects.set(made!.id, id);
          this.collections.set(id, made!.id);
          addUndo("split project", said.onUndo!, () => {
            if (this.projects.has(home)) this.collections.set(id, home);
            if (this.emptyProject(made!.id)) this.projects.delete(made!.id);
          });
          break;
        }
        case "delete project": {
          if (!project || project === base || !this.emptyProject(project)) return false;
          const name = this.projects.get(project)!;
          const said = deleteProject(project);
          this.projects.delete(project);
          addUndo("delete project", said.onUndo!, () => void this.projects.set(project, name));
          break;
        }
        case "import": {
          const id = `import-${mark}`;
          const c = collection(`c-${id}`, request(id));
          if (full) this.disk.refuse = (key) => key === COLLECTIONS_KEY;
          const pending = commitImport(importChoices({ collections: [c], suites: [{ ...newSuite(id), id: `s-${id}` }] }));
          if (full) {
            await expect(pending).rejects.toThrow("local storage is full");
            break;
          }
          const result = await pending;
          this.collections.set(c.id, base);
          this.entries.set(id, { kind: "request", id, name: id, home: c.id, text: `https://example.test/${id}` });
          this.entries.set(`s-${id}`, { kind: "suite", id: `s-${id}`, name: id, home: base });
          // Only the live import dialog can Undo. A new import replaces that dialog.
          this.notices.splice(0, this.notices.length, ...this.notices.filter((n) => n.label !== "import"));
          addUndo("import", () => {
            expect(result.undo()).toBe(true);
            this.app = dropGoneItems(this.app, hasItem, this.order());
          }, () => {
            // The generator chooses this notice only while its imported entries are untouched.
            this.collections.delete(c.id);
            this.entries.delete(id);
            this.entries.delete(`s-${id}`);
          });
          this.importAt = this.serial;
          break;
        }
        case "undo": {
          const index = target % this.notices.length;
          const notice = this.notices[index];
          if (!notice || (notice.label === "import" && this.importAt !== this.serial - 1)) return false;
          this.notices.splice(index, 1);
          notice.app();
          notice.model();
          this.undoCounts[notice.label] = (this.undoCounts[notice.label] ?? 0) + 1;
          break;
        }
        case "reload":
          this.reload();
          break;
      }
      if (full && this.disk.refusals > refused) this.fullWrites++;
      return true;
    } finally {
      this.disk.refuse = () => false;
    }
  }

  importAt = -1;
  fullWrites = 0;
  readonly undoCounts: Record<string, number> = {};

  promoteApp(id: string) {
    const t = this.appTab(id);
    if (t) this.app = promote(this.app, t.id);
  }

  promoteModel(id: string) {
    const model = this.tabs.find((t) => t.item === id);
    if (model) model.preview = false;
  }

  promoteItem(id: string) {
    this.promoteApp(id);
    this.promoteModel(id);
  }

  emptyProject(id: string) {
    return ![...this.collections.values()].includes(id) && ![...this.entries.values()].some((e) => e.kind !== "request" && e.home === id);
  }

  reload() {
    expect(fitTabs(this.app, (value) => save(TABS_KEY, value)), "tabs stored before restart").toEqual({ stored: true, leftOut: [] });
    this.checkLibrary(createLibraryStore().get());
    this.app = dropGoneItems(loadTabs(this.disk.data.get(TABS_KEY) ?? null, null), hasItem);
    this.tabs = [...this.tabs.filter((t) => t.pinned), ...this.tabs.filter((t) => !t.pinned)];
    this.closed = this.closed.filter((t) => t.dirty).map((t) => ({ ...t, preview: false }));
    // A normal window close asks about a tool draft. This restart chooses Discard.
    for (const id of this.drafts.keys()) setDraft(id, null);
    this.drafts.clear();
    this.notices.length = 0;
    for (const end of this.expire.splice(0)) end();
    this.reloads++;
  }

  checkLibrary(now: LibraryState) {
    const actual: Entry[] = listRequests(now.collections).map(({ request: def, collectionId }) =>
      ({ kind: "request", id: def.id, home: collectionId, name: def.name, text: def.url }));
    for (const kind of ["suite", "flow", "tool"] as const) {
      for (const { id, name, projectId, description } of now[lists[kind]]) {
        actual.push({ kind, id, name, home: projectId!, ...(description ? { description } : {}) });
      }
    }
    const sorted = (entries: Iterable<Entry>) => [...entries].map(({ link: _link, detached: _detached, reference: _reference, ...entry }) => entry).sort((a, b) => a.id.localeCompare(b.id));
    expect(sorted(actual), "saved item IDs, names, text and destinations").toEqual(sorted(this.entries.values()));
    expect(now.projects.map(({ id, name }) => [id, name]).sort(), "projects").toEqual([...this.projects].sort());
    expect(now.collections.map(({ id, projectId }) => [id, projectId]).sort(), "collection destinations").toEqual([...this.collections].sort());
    for (const { id, kind, link, detached, reference } of this.entries.values()) {
      if (reference) {
        const target = kind === "flow"
          ? now.flows.find((f) => f.id === id)!.nodes.find((n) => n.type === "run-request")?.requestId
          : now.tools.find((t) => t.id === id)!.calls[0]?.requestId;
        expect(target, "flow or tool still points at the same request").toBe(reference);
      }
      if (!link) continue;
      const c = now.suites.find((s) => s.id === id)!.cases[0];
      expect(c.request, "case link identity").toMatchObject(detached === undefined ? { kind: "linked", requestId: link } : { kind: "own" });
      expect(resolveCase(c, requestFinder(now.collections)).request, "case still sends the intended request").toMatchObject({
        url: detached ?? this.entries.get(link)!.text, method: "POST",
      });
    }
  }

  check() {
    this.checkLibrary(libraryStore.get());
    const normalize = (t: OpenTab): Tab => isRequestTab(t)
      ? { item: t.def.id, name: t.def.name, text: t.def.url, pinned: t.pinned, preview: t.preview }
      : { item: t.itemId, pinned: t.pinned, preview: t.preview };
    const tabs = this.app.tabs.filter((t) => t.def?.url !== "").map(normalize);
    expect(tabs, "open tabs and their working copies").toEqual(this.tabs);
    if (tabs.length > 0) {
      expect(normalize(this.app.tabs.find((t) => t.id === this.app.activeId)!).item, "active tab").toBe(this.active);
      expect(this.order().map((id) => this.app.tabs.find((t) => t.id === id)!).filter((t) => t.def?.url !== "").map((t) => normalize(t).item), "tab display order").toEqual(this.modelOrder());
    }
    for (const t of this.app.tabs) if (!isRequestTab(t)) expect(tabName(t)).toBe(this.entries.get(t.itemId)?.name);
    expect(this.app.closed.filter((t) => t.def?.url !== "").map((t) => ({ ...normalize(t), dirty: t.unsaved })), "closed tabs").toEqual(this.closed);
    for (const e of this.entries.values()) if (e.kind === "tool") {
      const draft = toolViews.get(e.id).draft;
      expect(draft ? { id: draft.id, text: draft.description, name: draft.name, home: draft.projectId } : null, "tool draft").toEqual(
        this.drafts.has(e.id) ? { id: e.id, text: this.drafts.get(e.id), name: e.name, home: e.home } : null,
      );
    }
  }
}

function importChoices(parts: object) {
  const text = JSON.stringify({ app: "rest-runner", version: 4, ...parts });
  return scanText("synthetic.json", text).items.map(defaultChoice);
}


async function replay(steps: readonly Step[], coverage?: Map<string, number>) {
  const session = new Session();
  try {
    for (const step of steps) {
      if (!await session.step(step)) continue;
      coverage?.set(step.action, (coverage.get(step.action) ?? 0) + 1);
      try {
        session.check();
      } catch (error) {
        const mismatch = error as { actual?: unknown; expected?: unknown };
        throw new Error(`After ${step.action}: ${String(error)}\nactual: ${JSON.stringify(mismatch.actual)}\nexpected: ${JSON.stringify(mismatch.expected)}`);
      }
    }
    session.reload();
    session.check();
    return { reloads: session.reloads, fullWrites: session.fullWrites, undos: session.undoCounts };
  } finally {
    session.dispose();
  }
}

async function failure(steps: readonly Step[]) {
  try {
    await replay(steps);
    return null;
  } catch (error) {
    return String(error);
  }
}

/** Remove chunks, then individual actions, preserving the original failed invariant. */
async function shrink(steps: Step[], error: string) {
  const signature = (value: string) => value.split("\n")[0].replace(/: expected .*$/, "");
  for (let size = Math.ceil(steps.length / 2); size > 0; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let index = 0; index < steps.length;) {
      const shorter = [...steps.slice(0, index), ...steps.slice(index + size)];
      const shorterError = await failure(shorter);
      if (shorterError && signature(shorterError) === signature(error)) {
        steps = shorter;
        index = 0;
      } else index += size;
    }
  }
  return steps;
}

it("keeps saved work, tabs and drafts through seeded Library sequences", async () => {
  const coverage = new Map<string, number>();
  const undos: Record<string, number> = {};
  let reloads = 0;
  let fullWrites = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const random = rng(seed);
    const steps = Array.from({ length: 90 }, (): Step => ({
      action: commands[Math.floor(random() * commands.length)],
      target: Math.floor(random() * 1024),
      full: random() < 0.22,
    }));
    try {
      const result = await replay(steps, coverage);
      reloads += result.reloads;
      fullWrites += result.fullWrites;
      for (const [label, count] of Object.entries(result.undos)) undos[label] = (undos[label] ?? 0) + count;
    } catch (error) {
      const shortest = await shrink(steps, String(error));
      throw new Error(`Seed ${seed}: ${JSON.stringify(shortest)}\n${await failure(shortest)}`);
    }
  }
  expect([...coverage.keys()].sort()).toEqual([...commands].sort());
  expect(reloads).toBeGreaterThan(80);
  expect(fullWrites).toBeGreaterThan(0);
  console.info(`80 sequences, 7200 generated actions, ${reloads} reloads, ${fullWrites} actions with refused writes; Undo ${JSON.stringify(undos)}; executed ${JSON.stringify(Object.fromEntries(coverage))}`);
}, 10_000);







function inSession<T>(check: (session: Session) => T): T {
  const session = new Session();
  try {
    return check(session);
  } finally {
    session.dispose();
  }
}

it("reopen after Close, Open, Type should preserve the edit in one tab for the saved request", () => inSession((session) => {
  const alpha = session.entries.get("alpha")!;
  session.open(alpha);
  session.app = closeTab(session.app, session.appTab(alpha.id).id, session.order());
  session.open(alpha);
  const typed = "https://example.test/new-edit";
  session.app = updateTabDef(session.app, session.appTab(alpha.id).id, { url: typed });
  const count = session.app.tabs.length;
  session.app = reopenClosed(session.app);
  expect(session.app.tabs).toHaveLength(count);
  expect(session.app.tabs.filter((t) => t.def?.id === alpha.id).map((t) => t.def?.url)).toEqual([typed]);
}));

it("Undo of a deleted pinned suite should reopen it pinned", async () => {
  const session = new Session();
  try {
    session.open(session.entries.get("suite")!);
    await session.step({ action: "pin", target: 1 });
    await session.step({ action: "delete", target: 2 });
    await session.step({ action: "undo", target: 0 });
    expect(session.app.tabs.find((t) => !isRequestTab(t) && t.itemId === "suite")?.pinned).toBe(true);
  } finally {
    session.dispose();
  }
});

it("Undo of a deleted tool should restore unsaved Build text", () => inSession((session) => {
  const tool = libraryStore.get().tools[0];
  const typed = "typed Build description";
  setDraft(tool.id, { ...tool, description: typed });
  session.drafts.set(tool.id, typed);
  const notice = deleteItem("tool", tool.id)!;
  notice.onUndo!();
  expect({ saved: libraryStore.get().tools[0].id, draft: toolViews.get(tool.id).draft?.description }).toEqual({ saved: tool.id, draft: typed });
}));

it("a successful tab write accounts for a closed draft it omitted to fit", () => inSession((session) => {
  session.open(session.entries.get("alpha")!);
  const id = session.appTab("alpha").id;
  const typed = "https://example.test/closed-edit";
  session.app = updateTabDef(session.app, id, { url: typed });
  session.app = closeTab(session.app, id, session.order(), (t) => isTabUnsaved(t, libraryStore.get().collections));
  session.disk.refuse = (key, value) => key === TABS_KEY && value.includes(typed);
  expect(fitTabs(session.app, (value) => save(TABS_KEY, value))).toEqual({ stored: true, leftOut: [id] });
  expect(loadTabs(session.disk.data.get(TABS_KEY) ?? null, null).closed).toEqual([]);
  // While the app is open it can be reopened.
  expect(reopenClosed(session.app).tabs.some((t) => t.def?.url === typed)).toBe(true);
}));

it("Undo of a deleted request should leave a newer save of it in another collection intact", () => inSession((session) => {
  const beta = session.entries.get("beta")!;
  const editor = session.appTab(beta.id);
  if (!isRequestTab(editor)) throw new Error("expected request");
  const old = removeWithRestore(libraryStore.get().collections, beta.id)!;
  session.write(() => old.collections);
  const typed = "https://example.test/re-saved";
  const plan = planInsert(libraryStore.get().collections, { dest: dest("left") }, [requestNode({ ...editor.def, url: typed })]);
  if ("gone" in plan) throw new Error(plan.gone);
  session.write(() => plan.next);
  session.write(old.restore);
  expect(listRequests(libraryStore.get().collections).filter(({ request: def }) => def.id === beta.id)
    .map(({ collectionId, request: def }) => [collectionId, def.url])).toEqual([["left", typed]]);
}));

it("Replace during import asks about an unsaved tool edit before it changes anything", async () => {
  const session = new Session();
  try {
    const tool = libraryStore.get().tools[0];
    const typed = "typed Build description";
    setDraft(tool.id, { ...tool, description: typed });
    session.drafts.set(tool.id, typed);
    const choices = importChoices({ toolsVersion: 7, tools: [{ ...tool, description: "from file" }] });
    const replace = choices.map((c) => ({ ...c, resolution: "replace" as const }));
    const state = () => [libraryStore.get().tools[0].description, toolViews.get(tool.id).draft?.description];
    expect(draftsReplacedBy(replace)).toEqual([tool.id]);
    expect(draftsReplacedBy(choices.map((c) => ({ ...c, resolution: "keep-both" as const })))).toEqual([]);
    // Without an answer, as after Cancel, nothing changes.
    await expect(commitImport(replace)).rejects.toThrow("has unsaved changes");
    expect(state()).toEqual([tool.description, typed]);
    // Storage has no room for the file: the edits are unsaved again.
    session.disk.refuse = (_key, text) => text.includes("from file");
    await expect(commitImport(replace, new Map([[tool.id, "save"]]))).rejects.toThrow("local storage is full");
    expect(state()).toEqual([tool.description, typed]);
    session.disk.refuse = () => false;
    const saved = await commitImport(replace, new Map([[tool.id, "save"]]));
    expect(state()).toEqual(["from file", undefined]);
    expect(saved.undo()).toBe(true);
    expect(state()).toEqual([typed, undefined]);
    setDraft(tool.id, { ...libraryStore.get().tools[0], description: "typed again" });
    const discarded = await commitImport(replace, new Map([[tool.id, "discard"]]));
    expect(state()).toEqual(["from file", undefined]);
    expect(discarded.undo()).toBe(true);
    expect(state()).toEqual([typed, undefined]);
  } finally {
    session.dispose();
  }
});


it("harness self-test: the oracle detects three planted faults in observable Library state", async () => {
  const session = new Session();
  try {
    session.open(session.entries.get("alpha")!);
    await session.step({ action: "type", target: 1 });
    session.check();
    const correct = session.app;
    const draft = session.appTab("alpha").def!;
    // A tab-index mix-up sends alpha's typed text to beta.
    session.app = updateTabDef(correct, session.appTab("beta").id, { url: draft.url });
    expect(() => session.check()).toThrow(/open tabs and their working copies/);
    session.app = correct;
    session.check();

    // The disk has a stale payload despite Save reporting success.
    await session.step({ action: "save", target: 1 });
    session.check();
    const text = session.disk.data.get(COLLECTIONS_KEY)!;
    session.disk.data.set(COLLECTIONS_KEY, text.replace(draft.url, "https://example.test/stale"));
    expect(() => session.checkLibrary(createLibraryStore().get())).toThrow(/saved item IDs, names, text and destinations/);
    session.disk.data.set(COLLECTIONS_KEY, text);
    session.checkLibrary(createLibraryStore().get());

    // An ID rewrite points a case at the other saved request.
    libraryStore.update((now) => ({
      ...now, suites: now.suites.map((s) => ({
        ...s, cases: s.cases.map((c) => ({
          ...c, request: { kind: "linked", requestId: "beta", overrides: { method: "POST" } },
        })),
      })),
    }));
    expect(() => session.check()).toThrow(/case link identity/);
  } finally {
    session.dispose();
  }
});


it("import and Undo retain existing links and remap a colliding request for the imported suite", async () => {
  const session = new Session();
  try {
    const imported = request("alpha", "From file", "https://example.test/from-file");
    const suite = {
      ...newSuite("Imported checks"), id: "imported-suite",
      cases: [{ ...newTestCase(), request: { kind: "linked" as const, requestId: "alpha", overrides: {} } }],
    };
    const text = toWorkspaceFile([collection("from-file", imported)], [], { suites: [suite] });
    const result = await commitImport(scanText("synthetic.json", text).items.map(defaultChoice));
    const now = createLibraryStore().get();
    const landed = listRequests(now.collections).find((r) => r.request.name === imported.name)!.request;
    expect(landed.id).not.toBe("alpha");
    const incoming = now.suites.find((s) => s.name === suite.name)!.cases[0];
    expect(incoming.request).toMatchObject({ kind: "linked", requestId: landed.id });
    expect(resolveCase(incoming, requestFinder(now.collections)).request.url).toBe(imported.url);
    expect(now.suites.find((s) => s.id === "suite")!.cases[0].request).toMatchObject({ kind: "linked", requestId: "alpha" });
    expect(result.undo()).toBe(true);
    session.checkLibrary(createLibraryStore().get());
  } finally {
    session.dispose();
  }
});
