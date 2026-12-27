// Many saved runs at once, for checks and measures. They are copies of one run the app saved itself, so their shape is the app's own.
import type { Page } from "@playwright/test";
import type { Run, RunEntry } from "../src/lib/run";
import type { KeyedItem, StoredListing, StoredPiece, StoredRun } from "../src/lib/runs/record";

interface Copies {
  count: number;
  /** About how many bytes each copy takes; at least the size of the run itself. */
  bytes?: number;
  /** The newest copy started this many days ago, each other one a minute before the last. */
  daysAgo?: number;
  /** Added to the ids, so that a second call does not replace the first one's. */
  prefix?: string;
}

/** Adds copies of the newest saved run. The app must be open and have saved one. Returns the bytes written. */
export function copyRun(page: Page, { count, bytes = 0, daysAgo = 0, prefix = "copy" }: Copies): Promise<number> {
  return page.evaluate(
    async ({ count, bytes, daysAgo, prefix }) => {
      const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
      const db = await result(indexedDB.open("rest-runner-runs"));
      const stores = ["runs", "pieces", "listings"];
      const read = db.transaction(stores);
      const [runs, pieces, listings] = (await Promise.all(stores.map((s) => result(read.objectStore(s).getAll())))) as [StoredRun[], StoredPiece[], StoredListing[]];
      const run = runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt)).at(-1)!;
      const own = pieces.filter((p) => p.runId === run.id);
      const rows = listings.filter((l) => l.runId === run.id);
      // The padding goes into a note of the first item, a text that is masked like any other.
      const pad = Math.max(0, bytes - run.bytes);
      if (pad) {
        const first = own.find((p) => p.seq === 1)!;
        const items = JSON.parse(new TextDecoder().decode(first.json)) as KeyedItem[];
        (items[0].item as { notes: string[] }).notes = ["made-up answer text ".repeat(Math.ceil(pad / 20))];
        const json = new TextEncoder().encode(JSON.stringify(items));
        run.bytes += json.byteLength - first.json.byteLength;
        first.json = json;
      }
      const newest = Date.now() - daysAgo * 24 * 60 * 60_000;
      for (let i = 0; i < count; i += 100) {
        const tx = db.transaction(stores, "readwrite");
        const saved = new Promise<void>((resolve, reject) => ((tx.oncomplete = () => resolve()), (tx.onabort = () => reject(tx.error))));
        for (let n = i; n < Math.min(count, i + 100); n++) {
          const id = `${prefix}-${n}`;
          const startedAt = new Date(newest - n * 60_000).toISOString();
          tx.objectStore("runs").put({ ...run, id, startedAt, keptFrom: startedAt, trimAt: startedAt, summary: { ...run.summary, id, startedAt } });
          for (const p of own) tx.objectStore("pieces").put({ ...p, runId: id });
          for (const l of rows) {
            const row = { ...(l.row as object), id, startedAt };
            tx.objectStore("listings").put({ ...l, runId: id, row, lists: l.lists.map(([list, , , step]) => [list, startedAt, id, step]) });
          }
        }
        await saved;
      }
      db.close();
      return run.bytes * count;
    },
    { count, bytes, daysAgo, prefix },
  );
}

/** Makes the saved runs of rows into runs of a CSV file, as versions without sheets saved them. Start the app again to see them. */
export function asCsvRuns(page: Page): Promise<void> {
  return page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const tx = db.transaction(["pieces", "listings"], "readwrite");
    const [pieces, listings] = (await Promise.all([result(tx.objectStore("pieces").getAll()), result(tx.objectStore("listings").getAll())])) as [StoredPiece[], StoredListing[]];
    const plain = (_key: string, value: unknown) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const { ofSheet: _o, rowId: _r, ...rest } = value as Record<string, unknown>;
        return rest;
      }
      return value;
    };
    for (const p of pieces) tx.objectStore("pieces").put({ ...p, json: new TextEncoder().encode(JSON.stringify(JSON.parse(new TextDecoder().decode(p.json), plain))) });
    for (const l of listings) tx.objectStore("listings").put({ ...l, row: JSON.parse(JSON.stringify(l.row), plain) });
    await new Promise<void>((resolve, reject) => ((tx.oncomplete = () => resolve()), (tx.onabort = () => reject(tx.error))));
    db.close();
  });
}

/** The saved CSV runs as they are stored, the oldest first. */
export function csvRuns(page: Page): Promise<Run[]> {
  return page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const db = await result(indexedDB.open("rest-runner-runs"));
    const tx = db.transaction(["runs", "pieces"]);
    const [runs, pieces] = (await Promise.all([result(tx.objectStore("runs").getAll()), result(tx.objectStore("pieces").getAll())])) as [StoredRun[], StoredPiece[]];
    db.close();
    const read = (piece: StoredPiece) => JSON.parse(new TextDecoder().decode(piece.json));
    return runs
      .filter((r) => r.summary.subject.kind === "csv")
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
      .map((r) => {
        const [head, ...rest] = pieces.filter((p) => p.runId === r.id).sort((a, b) => a.seq - b.seq);
        return { ...read(head).run, entries: rest.flatMap((p) => (read(p) as KeyedItem[]).map((i) => i.item as RunEntry)) };
      });
  });
}

/**
 * Every byte the app has stored in IndexedDB and local storage, as text. Left out is the list of environments: a browser
 * has no keychain, so there it keeps the secrets themselves (see docs/data-and-storage.md).
 */
export function everyStoredByte(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const result = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));
    const { "rest-runner.environments": _secrets, ...local } = { ...localStorage } as Record<string, string>;
    const parts = [JSON.stringify(local)];
    for (const { name } of await indexedDB.databases()) {
      const db = await result(indexedDB.open(name!));
      for (const store of db.objectStoreNames) {
        const all = db.transaction(store).objectStore(store);
        const [keys, values] = await Promise.all([result(all.getAllKeys()), result(all.getAll())]);
        parts.push(JSON.stringify([keys, values], (_k, v) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : v)));
      }
      db.close();
    }
    return parts.join("\n");
  });
}
