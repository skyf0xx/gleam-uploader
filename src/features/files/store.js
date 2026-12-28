// The drive's state: the wallet's files, the newest saved index and the changes waiting to be saved.
// Per wallet, this browser remembers the index it last saw, unsaved changes, chosen views and uploads that
// arweave.net doesn't list yet. All of it can be lost safely: Arweave holds the files and the saved index.
import { create } from "zustand";
import { builtOn, latestIndex, listFiles, saveIndex } from "./drive.js";
import { EMPTY, applyAll, changes, newest } from "./logic.js";

const KEY = "gleam-files:";
const RECENT_SECONDS = 24 * 3600;
// How long a save can still lose to one from another device that hadn't seen it.
const RACE_SECONDS = 3600;

function read(address) {
  try {
    const s = JSON.parse(localStorage.getItem(KEY + address)) ?? {};
    const fresh = (s.recent ?? []).filter((i) => Date.now() / 1000 - i.time < RECENT_SECONDS);
    return { base: s.base ?? null, ops: s.ops ?? [], sent: s.sent ?? null, views: s.views ?? {}, recent: fresh };
  } catch {
    return { base: null, ops: [], sent: null, views: {}, recent: [] };
  }
}

const blank = { address: null, listed: [], recent: [], base: null, ops: [], sent: null, recovered: false, views: {}, files: "idle", folders: "idle", error: "", folderError: "", saving: false, saveError: "" };

// Listed files, with uploads arweave.net doesn't list yet on top.
export function allFiles({ listed, recent }) {
  const ids = new Set(listed.map((i) => i.id));
  const previews = new Map(recent.filter((i) => i.preview).map((i) => [i.id, i.preview]));
  return [...recent.filter((i) => !ids.has(i.id)), ...listed.map((i) => (previews.has(i.id) ? { ...i, preview: previews.get(i.id) } : i))];
}

// files and folders: "idle" | "loading" | "loaded" | "error".
export const useDrive = create((set, get) => {
  const keep = () => {
    const { address, base, ops, sent, views, recent } = get();
    if (!address) return;
    try {
      localStorage.setItem(KEY + address, JSON.stringify({ base, ops, sent, views, recent: recent.map(({ preview, ...i }) => i) }));
    } catch {
      // Storage is full or blocked: this session still works from memory.
    }
  };
  const put = (fields) => {
    set(fields);
    keep();
  };
  // Takes in a copy read from Arweave. Two devices can save within the same minute, before either sees the other: the
  // newer copy wins, and the device that lost puts its changes back in the list to be saved again.
  const adopt = async (address, found) => {
    const { base, sent } = get();
    const win = newest(base, found);
    let lost = false;
    let done = false;
    if (sent && win) {
      if (win.id !== sent.id) {
        done = await builtOn(win, sent);
        lost = !done;
      } else done = found?.id === sent.id && Date.now() / 1000 - sent.at > RACE_SECONDS;
    }
    if (get().address !== address) return;
    put({ base: win, ...(lost ? { ops: [...sent.ops, ...get().ops], recovered: true } : {}), ...(lost || done ? { sent: null } : {}) });
  };
  const loadFolders = async (address) => {
    set({ folders: "loading", folderError: "" });
    try {
      await adopt(address, await latestIndex(address));
      if (get().address === address) set({ folders: "loaded" });
    } catch (e) {
      if (get().address === address) set({ folders: "error", folderError: e.message });
    }
  };
  const loadFiles = async (address) => {
    set({ files: "loading", error: "", listed: [] });
    try {
      let cursor = null;
      do {
        const page = await listFiles(address, cursor);
        if (get().address !== address) return;
        const ids = new Set(get().listed.map((i) => i.id));
        set({ listed: [...get().listed, ...page.items.filter((i) => !ids.has(i.id))] });
        cursor = page.hasNext && page.cursor !== cursor ? page.cursor : null;
      } while (cursor);
      set({ files: "loaded" });
    } catch (e) {
      if (get().address === address) set({ files: "error", error: e.message });
    }
  };
  return {
    ...blank,
    reset: () => set(blank),
    load: async (address) => {
      set({ ...blank, address, ...read(address) });
      await Promise.all([loadFolders(address), loadFiles(address)]);
    },
    retry: () => {
      const { address, files, folders } = get();
      if (files === "error") loadFiles(address);
      if (folders === "error") loadFolders(address);
    },
    // Re-reads the newest files and index, so uploads confirm and saves from another device appear. Failures wait for the next one.
    refresh: async () => {
      const { address, files, folders, saving } = get();
      if (!address || saving || files !== "loaded" || folders !== "loaded") return;
      const [page, found] = await Promise.all([listFiles(address).catch(() => null), latestIndex(address).catch(() => null)]);
      if (get().address !== address || get().saving) return;
      if (page) {
        const fresh = new Map(page.items.map((i) => [i.id, i]));
        const ids = new Set(get().listed.map((i) => i.id));
        set({ listed: [...page.items.filter((i) => !ids.has(i.id)), ...get().listed.map((i) => fresh.get(i.id) ?? i)] });
      }
      if (found) await adopt(address, found).catch(() => {});
    },
    act: (...added) => {
      const { base, ops, saving } = get();
      if (saving) return;
      const from = base?.index ?? EMPTY;
      const next = [...ops, ...added];
      put({ ops: changes(from, applyAll(from, next), allFiles(get())).length ? next : [], saveError: "" });
    },
    discard: () => put({ ops: [], recovered: false, saveError: "" }),
    setView: (folder, view) => put({ views: { ...get().views, [folder]: view } }),
    // items: files just uploaded, shaped like listed ones.
    addRecent: (items) => put({ recent: [...items, ...get().recent.filter((r) => !items.some((i) => i.id === r.id))] }),
    // Returns whether the save reached Arweave. Changes stay in the list until it does.
    save: async (gleam) => {
      const { address } = get();
      if (get().saving || !get().ops.length) return false;
      set({ saving: true, saveError: "" });
      try {
        if ((await gleam.getActiveAddress()) !== address) throw new Error("Gleam is on a different wallet now. Switch back to save these changes.");
        await adopt(address, await latestIndex(address));
        const { ops, base, sent } = get();
        const saved = await saveIndex({ owner: address, ops, known: base, gleam });
        if (get().address !== address) return false;
        put({ base: saved, ops: [], recovered: false, sent: { id: saved.id, seq: saved.index.seq, at: saved.index.savedAt, ops: [...(sent?.ops ?? []), ...ops] }, folders: "loaded", saving: false });
        return true;
      } catch (e) {
        set({ saving: false, saveError: `${e?.message ?? e} Your changes are still here.` });
        return false;
      }
    },
  };
});
