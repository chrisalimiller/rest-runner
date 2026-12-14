import { Worker as NodeWorker } from "node:worker_threads";
import { readFileSync } from "node:fs";

// Executes the actual worker source in a real separate thread, behind the small part of the Web Worker API that runRegex uses.
const source = readFileSync(new URL("./regexWorker.ts", import.meta.url), "utf8").replace(/: MessageEvent<\{[^}]*\}>/, "");

export class ThreadWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  thread: NodeWorker;
  constructor() {
    this.thread = new NodeWorker(`const {parentPort} = require('node:worker_threads'); const self = {postMessage: v => parentPort.postMessage(v)}; ${source}; parentPort.on('message', data => self.onmessage({data}));`, { eval: true });
    this.thread.on("message", (data) => this.onmessage?.({ data } as MessageEvent));
    this.thread.on("error", () => this.onerror?.());
  }
  postMessage(value: unknown) { this.thread.postMessage(value); }
  terminate() { void this.thread.terminate(); }
}
