// The uploader's state. Files live in memory only: a File can't be persisted, and a reload clears the list.
import { create } from "zustand";
import { contentType, fileKey, isFree, niceTitle, partitionFiles } from "./logic.js";
import * as net from "./net.js";

let tagId = 0;

export const makeRow = (file) => ({
  key: fileKey(file),
  file,
  name: file.name,
  size: file.size,
  type: contentType(file),
  free: isFree(file.size),
  title: niceTitle(file.name),
  status: "ready",
  progress: null,
  id: null,
  message: "",
  price: isFree(file.size) ? null : { state: "loading" },
});

export const useUpload = create((set, get) => ({
  rows: [],
  license: "",
  udl: { commercial: "Allowed-With-Credit", derivation: "Allowed-With-Credit" },
  customRows: [],
  notice: "",
  patch: (key, fields) => set({ rows: get().rows.map((r) => (r.key === key ? { ...r, ...fields } : r)) }),
  addFiles: (files) => {
    const { add, duplicates, empty, tooBig } = partitionFiles(get().rows.map((r) => r.key), [...files]);
    const rows = add.map(makeRow);
    const notes = [];
    if (duplicates) notes.push(`${duplicates} ${duplicates === 1 ? "is" : "are"} already in the list.`);
    if (empty) notes.push(`${empty} empty ${empty === 1 ? "file was" : "files were"} skipped.`);
    if (tooBig) notes.push(`${tooBig} ${tooBig === 1 ? "file" : "files"} over 256 MB ${tooBig === 1 ? "was" : "were"} skipped.`);
    set({ rows: [...get().rows, ...rows], notice: notes.join(" ") });
    rows.filter((r) => !r.free).forEach((r) => get().loadPrice(r.key));
    return rows.length;
  },
  loadPrice: async (key) => {
    const row = get().rows.find((r) => r.key === key);
    if (!row || row.free) return;
    get().patch(key, { price: { state: "loading" } });
    try {
      const winston = await net.fetchPrice(row.size);
      get().patch(key, { price: { state: "ok", winston: winston.toString() } });
    } catch {
      get().patch(key, { price: { state: "error" } });
    }
  },
  retryPrices: () => get().rows.filter((r) => r.price?.state === "error").forEach((r) => get().loadPrice(r.key)),
  remove: (key) => set({ rows: get().rows.filter((r) => r.key !== key) }),
  setTitle: (key, title) => get().patch(key, { title }),
  setLicense: (license) => set({ license }),
  setUdl: (fields) => set({ udl: { ...get().udl, ...fields } }),
  addTag: () => set({ customRows: [...get().customRows, { id: ++tagId, name: "", value: "" }] }),
  setTag: (id, fields) => set({ customRows: get().customRows.map((t) => (t.id === id ? { ...t, ...fields } : t)) }),
  removeTag: (id) => set({ customRows: get().customRows.filter((t) => t.id !== id) }),
  // Asks the gateway whether an upload with an id exists; a found one becomes accepted.
  checkRow: async (key) => {
    const row = get().rows.find((r) => r.key === key);
    if (!row?.id) return;
    get().patch(key, { message: "Checking…" });
    const found = await net.checkLink(row.id, { bundle: row.bundle });
    if (found === "found" || found === "pending") get().patch(key, { status: "accepted", message: "" });
    else get().patch(key, { message: found === "missing" ? "Not found yet. Wait a minute and check again." : "Couldn't reach arweave.net. Check again." });
  },
  reset: () => set({ rows: [], notice: "" }),
}));
