import type { Memory } from "../../src/review/pullRequests";

/** Keeps values like VS Code does. */
export function createMemory(): Memory {
  const values = new Map<string, unknown>();
  return {
    get: <T>(key: string, initial: T) => (values.has(key) ? (values.get(key) as T) : initial),
    update: (key, value) => values.set(key, structuredClone(value)),
  };
}
