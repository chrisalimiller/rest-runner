/** Waits for a turn and returns the function that gives it back. */
export function takeTurn(pool: "run" | "page" | "separate" | "build" | "heavy"): Promise<() => void>;
