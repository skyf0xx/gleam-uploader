// Reading what a share link needs from arweave.net: the wallet's newest saved index and every file it lists.
// No wallet, and nothing is kept in the browser.
import { create } from "zustand";
import { latestIndex, listFiles } from "./drive.js";
import { NewerIndex } from "./logic.js";

// Errors are worded for the wallet's owner; a visitor isn't one.
const forVisitor = (e) =>
  e instanceof NewerIndex ? "It was saved by a newer version of Gleam Files. Reload the page to see it."
    : /\byour\b/i.test(e.message) ? "arweave.net couldn't serve the saved folders. Try again in a minute."
      : e.message;

// status: "loading" | "loaded" | "error". index: undefined until read, null when the wallet has never saved one.
// Only "loaded" means `items` is the whole listing.
export const useShare = create((set, get) => {
  let run = 0;
  return {
    owner: null,
    root: null,
    status: "loading",
    index: undefined,
    items: [],
    error: "",
    load: async (owner, root) => {
      const mine = ++run;
      set({ owner, root, status: "loading", index: undefined, items: [], error: "" });
      try {
        const found = await latestIndex(owner);
        if (mine !== run) return;
        set({ index: found?.index ?? null });
        let cursor = null;
        let more = !!found;
        while (more) {
          const page = await listFiles(owner, cursor);
          if (mine !== run) return;
          const ids = new Set(get().items.map((i) => i.id));
          set({ items: [...get().items, ...page.items.filter((i) => !ids.has(i.id))] });
          if (page.hasNext && (!page.cursor || page.cursor === cursor)) throw new Error("arweave.net stopped partway through the list.");
          more = page.hasNext;
          cursor = page.cursor;
        }
        set({ status: "loaded" });
      } catch (e) {
        if (mine === run) set({ status: "error", error: forVisitor(e) });
      }
    },
    retry: () => get().load(get().owner, get().root),
  };
});
