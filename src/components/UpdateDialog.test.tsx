import { afterEach, describe, expect, it, vi } from "vitest";
import { UpdateDialog } from "./UpdateDialog";

const drafts = vi.hoisted(() => new Map<string, string>());
vi.mock("react", async (load) => {
  const react = await load<typeof import("react")>();
  return {
    ...react,
    useEffect: vi.fn(),
    useRef: (value: unknown) => ({ current: value }),
    useState: (initial: unknown) => {
      const value = typeof initial === "function" ? initial() : initial;
      return [drafts.get(value) ?? value, vi.fn()];
    },
  };
});
vi.mock("./useRainbowBrackets", () => ({ useRainbowBrackets: () => false }));
vi.mock("./useIndentRainbow", () => ({ useIndentRainbow: () => false }));

afterEach(() => {
  drafts.clear();
  vi.unstubAllGlobals();
});

describe("Settings dismissal", () => {
  it("saves both drafts before the modal closes on Escape or backdrop click", () => {
    drafts.set("300", "7");
    drafts.set("4194304", "5000");
    const writes = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: writes.set.bind(writes) });
    const onClose = vi.fn(() => {
      expect(writes.get("rest-runner.request-timeout-seconds")).toBe("7");
      expect(writes.get("rest-runner.response-limit")).toBe("5000");
    });
    UpdateDialog({ onClose }).props.onClose();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the modal open when a changed limit cannot be saved", () => {
    drafts.set("300", "7");
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("Storage full"); } });
    const onClose = vi.fn();
    UpdateDialog({ onClose }).props.onClose();
    expect(onClose).not.toHaveBeenCalled();
  });
});
