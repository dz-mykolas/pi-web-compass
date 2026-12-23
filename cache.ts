import type { McpClient } from "@earendil-works/pi-mcp";
import type { ApiKey } from "./shared.ts";

export type Tool = Awaited<ReturnType<McpClient["listTools"]>>[number];
export type SavedCatalog = {
  checkedAt: number;
  lastDiscoveredAt: number;
  tools: Tool[];
  error: string;
};
export type CatalogStore = {
  binding: (service: ApiKey) => string;
  read: (service: ApiKey) => SavedCatalog | undefined;
  write: (service: ApiKey, binding: string, value: SavedCatalog) => Promise<void>;
};
export const day = 24 * 60 * 60 * 1000;
export function isDue(row: SavedCatalog | undefined, now = Date.now()) {
  return !row || row.checkedAt > now || now - row.checkedAt >= day;
}

export function memoryCatalogs(): CatalogStore {
  const values = new Map<ApiKey, SavedCatalog>();
  return {
    binding: (k) => k,
    read: (k) => values.get(k),
    write: async (k, _, value) => {
      values.set(k, value);
    },
  };
}

// A cache belongs to one Web Compass instance. No timer or background network work.
export function catalogCache(store: CatalogStore, now = Date.now) {
  const pending = new Map<ApiKey, { binding: string; promise: Promise<SavedCatalog> }>();
  function get(k: ApiKey, discover: () => Promise<Tool[]>, force = false) {
    const binding = store.binding(k);
    const active = pending.get(k);
    if (active && active.binding === binding) return active.promise;
    const previous = store.read(k);
    if (!force && previous && !isDue(previous, now())) return Promise.resolve(previous);
    const refresh = async (): Promise<SavedCatalog> => {
      if (store.binding(k) !== binding || pending.get(k) !== job)
        throw Error("Provider changed during discovery.");
      let row: SavedCatalog;
      try {
        const tools = await discover();
        const checkedAt = now();
        row = { tools, checkedAt, lastDiscoveredAt: checkedAt, error: "" };
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        row = {
          tools: [],
          checkedAt: now(),
          lastDiscoveredAt: previous?.lastDiscoveredAt ?? 0,
          error:
            error instanceof Error && error.message ? error.message.slice(0, 400) : "Tool discovery failed.",
        };
      }
      if (store.binding(k) !== binding || pending.get(k) !== job)
        throw Error("Provider changed during discovery.");
      await store.write(k, binding, row);
      return row;
    };
    const job = {
      binding,
      promise: Promise.resolve()
        .then(refresh)
        .finally(() => {
          if (pending.get(k) === job) pending.delete(k);
        }),
    };
    pending.set(k, job);
    return job.promise;
  }
  return { get, read: store.read };
}
