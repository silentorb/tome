import type { DormantStatus } from "../shared/http-client";
import { isServerDormantError } from "../shared/http-client";

/**
 * Dormant mode reaches the editor from whichever request first meets it (page load,
 * extension manifest, search, …). Calls through an API wrapped with
 * withDormantReporting report it here, and useCorpora shows the dormant panel.
 */
type DormantListener = (status: DormantStatus) => void;

const listeners = new Set<DormantListener>();

export function reportDormant(status: DormantStatus): void {
  for (const listener of listeners) listener(status);
}

export function subscribeDormant(listener: DormantListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Wrap every method of an API object so a ServerDormantError is reported, then rethrown. */
export function withDormantReporting<T extends object>(api: T): T {
  const wrapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(api)) {
    if (typeof value !== "function") {
      wrapped[key] = value;
      continue;
    }
    wrapped[key] = (...args: unknown[]) => {
      const result = (value as (...a: unknown[]) => unknown)(...args);
      if (result instanceof Promise) {
        return result.catch((err: unknown) => {
          if (isServerDormantError(err)) reportDormant(err.dormant);
          throw err;
        });
      }
      return result;
    };
  }
  return wrapped as T;
}
