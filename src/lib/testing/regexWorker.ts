// Isolated so pathological backtracking can be terminated by the caller.
self.onmessage = (event: MessageEvent<{ pattern: string; input: string; flags?: string }>) => {
  try {
    const found = new RegExp(event.data.pattern, event.data.flags).exec(event.data.input);
    // `text` is the first capture group when the pattern has one, else the whole match.
    self.postMessage({ result: found !== null, ...(found ? { text: found.length > 1 ? (found[1] ?? "") : found[0] } : {}) });
  } catch (e) {
    self.postMessage({ invalid: true, message: e instanceof Error ? e.message : String(e) });
  }
};
