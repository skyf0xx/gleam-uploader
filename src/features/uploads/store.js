// The list of the connected wallet's uploads, one page at a time.
// `fetch` is read at call time so tests can replace it.
import { create } from "zustand";
import { GRAPHQL, buildQuery, parsePage } from "./logic.js";

export async function fetchPage(owner, cursor) {
  let res;
  try {
    res = await fetch(GRAPHQL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildQuery(owner, cursor)),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new Error(`Couldn't reach arweave.net: ${e?.message ?? e}`);
  }
  if (!res.ok) throw new Error(`arweave.net answered ${res.status}.`);
  let body;
  try {
    body = await res.json();
  } catch {
    throw new Error("arweave.net answered with something unexpected, so the list can't be shown.");
  }
  return parsePage(body);
}

const blank = { address: null, items: [], cursor: null, hasNext: false, status: "idle", error: "" };

// status: "idle" | "loading" | "more" | "loaded" | "error". Answers for an address that is no longer current are dropped.
export const useUploads = create((set, get) => ({
  ...blank,
  reset: () => set(blank),
  load: async (address) => {
    set({ ...blank, address, status: "loading" });
    try {
      const page = await fetchPage(address, null);
      if (get().address !== address) return;
      set({ items: page.items, cursor: page.cursor, hasNext: page.hasNext, status: "loaded", error: "" });
    } catch (e) {
      if (get().address === address) set({ status: "error", error: e.message });
    }
  },
  more: async () => {
    const { address, cursor, hasNext, status } = get();
    if (!address || !hasNext || !cursor || status === "more" || status === "loading") return;
    set({ status: "more", error: "" });
    try {
      const page = await fetchPage(address, cursor);
      if (get().address !== address) return;
      set({ items: [...get().items, ...page.items], cursor: page.cursor, hasNext: page.hasNext, status: "loaded" });
    } catch (e) {
      if (get().address === address) set({ status: "error", error: e.message });
    }
  },
  // Re-reads the first page: rows already shown are updated in place, so a pending item turns confirmed, and new ones go on top. Failures are left for the next poll.
  refresh: async () => {
    const { address, status } = get();
    if (!address || status !== "loaded") return;
    try {
      const page = await fetchPage(address, null);
      if (get().address !== address) return;
      const fresh = new Map(page.items.map((i) => [i.id, i]));
      const known = new Set(get().items.map((i) => i.id));
      const added = page.items.filter((i) => !known.has(i.id));
      set({ items: [...added, ...get().items.map((i) => fresh.get(i.id) ?? i)] });
    } catch {
      // Kept as is; the next poll tries again.
    }
  },
  retry: () => {
    const { address, items } = get();
    return items.length ? get().more() : address ? get().load(address) : undefined;
  },
}));
