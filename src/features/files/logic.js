// The folder index: what it holds, how changes apply to it, and what the page shows from it.
// Files on Arweave are the source of truth. The index only says where each one sits, what it's called and
// whether it's hidden, so a file the index doesn't know still shows, in the folder its Folder tag names or in none.
import * as v from "valibot";

export const ROOT = "";
export const INDEX_APP = "Gleam Files Index";
export const NAME_MAX = 100;
export const EMPTY = { v: 1, seq: 0, prev: null, savedAt: 0, folders: [], files: {} };

const Id = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/));
const FolderId = v.pipe(v.string(), v.regex(/^[a-z0-9]{1,32}$/));
// Loose objects keep fields this version doesn't know, so saving from here never drops them.
const Index = v.looseObject({
  v: v.literal(1),
  seq: v.pipe(v.number(), v.integer(), v.minValue(1)),
  prev: v.nullable(Id),
  savedAt: v.number(),
  folders: v.array(v.looseObject({ id: FolderId, name: v.string(), parent: v.union([v.literal(ROOT), FolderId]) })),
  files: v.record(Id, v.looseObject({ in: v.optional(v.union([v.literal(ROOT), FolderId])), name: v.optional(v.string()), hidden: v.optional(v.boolean()) })),
});

export class NewerIndex extends Error {
  constructor() {
    super("Your folders were saved by a newer version of Gleam Files. Reload the page to update.");
  }
}

// The index in a saved copy, or null when the text isn't one. A newer format throws: treating it as missing would overwrite it.
export function parseIndex(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (Number.isInteger(raw?.v) && raw.v > 1) throw new NewerIndex();
  const r = v.safeParse(Index, raw);
  return r.success ? r.output : null;
}

// The newer of two saved copies ({ id, index }): the higher sequence number, then the later save.
export function newest(a, b) {
  if (!a || !b) return a ?? b;
  const d = a.index.seq - b.index.seq || a.index.savedAt - b.index.savedAt;
  return d >= 0 ? a : b;
}

export const newFolderId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => (n % 36).toString(36)).join("");

const setFiles = (index, ids, fields) => {
  const files = { ...index.files };
  for (const id of ids) files[id] = { ...files[id], ...fields };
  return { ...index, files };
};

// One change applied to an index. Changes are kept as a list and applied again to the newest saved copy before every
// save, so each must also make sense on an index that moved on: a folder already added is left alone.
export function applyOp(index, op) {
  switch (op.t) {
    case "addFolder":
      if (index.folders.some((f) => f.id === op.id)) return index;
      return { ...index, folders: [...index.folders, { id: op.id, name: op.name, parent: op.parent }] };
    case "renameFolder":
      return { ...index, folders: index.folders.map((f) => (f.id === op.id ? { ...f, name: op.name } : f)) };
    case "removeFolder": {
      // What the folder holds moves up to its parent. `files` are the ones there through their Folder tag alone.
      const gone = index.folders.find((f) => f.id === op.id);
      if (!gone) return index;
      const listed = Object.keys(index.files).filter((id) => index.files[id].in === op.id);
      const untouched = op.files.filter((id) => index.files[id]?.in === undefined);
      const next = setFiles(index, [...listed, ...untouched], { in: gone.parent });
      return { ...next, folders: index.folders.filter((f) => f.id !== op.id).map((f) => (f.parent === op.id ? { ...f, parent: gone.parent } : f)) };
    }
    case "move":
      return setFiles(index, op.ids, { in: op.to });
    case "rename":
      return setFiles(index, [op.id], { name: op.name });
    case "hide":
      return setFiles(index, op.ids, { hidden: op.hidden });
    default:
      throw new Error(`Unknown change: ${op.t}`);
  }
}
export const applyAll = (index, ops) => ops.reduce(applyOp, index);

// Every file with its place, name and hidden state. A folder that no longer exists counts as none.
export function place(items, index) {
  const known = new Set(index.folders.map((f) => f.id));
  return items.map((item) => {
    const e = index.files[item.id];
    const at = e?.in ?? item.folder ?? ROOT;
    return { ...item, folder: known.has(at) ? at : ROOT, name: e?.name || item.label, hidden: !!e?.hidden };
  });
}

export const folderName = (index, id) => (id === ROOT ? "Files" : index.folders.find((f) => f.id === id)?.name ?? "Files");

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
// A folder whose parent is gone sits at the top.
export function children(index, parent) {
  const known = new Set(index.folders.map((f) => f.id));
  return index.folders.filter((f) => (known.has(f.parent) ? f.parent : ROOT) === parent && f.id !== parent).sort(byName);
}

// Every folder below `from`, depth first, each with its depth. The visited set ends a loop in a damaged index.
export function tree(index, from = ROOT, depth = 1, seen = new Set()) {
  return children(index, from).flatMap((f) => {
    if (seen.has(f.id)) return [];
    seen.add(f.id);
    return [{ ...f, depth }, ...tree(index, f.id, depth + 1, seen)];
  });
}

// The folders above one, from the top down, without itself.
export function trail(index, id) {
  const out = [];
  const seen = new Set([id]);
  let at = index.folders.find((f) => f.id === id);
  while (at && at.parent !== ROOT && !seen.has(at.parent)) {
    seen.add(at.parent);
    at = index.folders.find((f) => f.id === at.parent);
    if (at) out.unshift(at);
  }
  return out;
}

export function nameProblem(index, parent, name, self = null) {
  const n = name.trim();
  if (!n) return "Give the folder a name.";
  if (n.length > NAME_MAX) return `Use up to ${NAME_MAX} characters.`;
  if (children(index, parent).some((f) => f.id !== self && f.name.toLowerCase() === n.toLowerCase())) return "There's already a folder with that name here.";
  return "";
}

// What saving would change, as rows for the review: a file moved away and back again counts as nothing.
export function changes(base, draft, items) {
  const rows = [];
  const before = new Map(base.folders.map((f) => [f.id, f]));
  const after = new Map(draft.folders.map((f) => [f.id, f]));
  for (const f of draft.folders) {
    const was = before.get(f.id);
    if (!was) rows.push({ key: f.id, text: f.name, note: "new folder" });
    else if (was.name !== f.name) rows.push({ key: f.id, text: f.name, note: "renamed" });
  }
  for (const f of base.folders) if (!after.has(f.id)) rows.push({ key: f.id, text: f.name, note: "folder removed" });
  const was = place(items, base);
  place(items, draft).forEach((f, i) => {
    const o = was[i];
    // Files that only left a removed folder are covered by that folder's row.
    if (f.folder !== o.folder && (o.folder === ROOT || after.has(o.folder))) rows.push({ key: `${f.id}-in`, text: f.name, note: `to ${folderName(draft, f.folder)}` });
    if (f.name !== o.name) rows.push({ key: `${f.id}-name`, text: f.name, note: "renamed" });
    if (f.hidden !== o.hidden) rows.push({ key: `${f.id}-hidden`, text: f.name, note: f.hidden ? "hidden" : "shown again" });
  });
  return rows;
}

export const isPhoto = (f) => !!f.type?.startsWith("image/");
// Photos up to this size load in albums and covers. Larger ones show a labelled tile and load when opened.
export const PHOTO_MAX = 10_000_000;
export const showsPhoto = (f) => isPhoto(f) && (!!f.preview || (f.size != null && f.size <= PHOTO_MAX));

// A folder that is mostly photos opens as an album; the top level opens as a list.
export const autoView = (folder, files) => (folder !== ROOT && files.filter(isPhoto).length > files.length / 2 ? "album" : "list");

const newestFirst = (a, b) => (b.time ?? 0) - (a.time ?? 0);

// The files in one folder or in every folder below it, hidden ones left out.
export function filesIn(files, folder) {
  return files.filter((f) => !f.hidden && f.folder === folder).sort(newestFirst);
}
export function filesUnder(files, index, folder) {
  const ids = new Set([folder, ...tree(index, folder).map((f) => f.id)]);
  return files.filter((f) => !f.hidden && ids.has(f.folder)).sort(newestFirst);
}

// An uploaded row as a listed file, shown until arweave.net lists the real one.
export const uploadedFile = (r, preview = null) => ({
  id: r.id, title: r.title, fileName: r.name, label: r.title || r.name, type: r.type.toLowerCase(), size: r.size, folder: r.folder ?? ROOT,
  time: Math.floor(Date.now() / 1000), pending: true, bundle: r.bundle ?? null, preview,
});

// Up to three photos for a folder's tile. Light ones go first, so a cover rarely downloads a full-size photo.
export function cover(files) {
  const light = (f) => (f.size <= 1_000_000 ? 0 : 1);
  return files.filter(showsPhoto).sort((a, b) => light(a) - light(b)).slice(0, 3);
}

export function search(files, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return files.filter((f) => {
    const text = `${f.name} ${f.label} ${f.fileName}`.toLowerCase();
    return !f.hidden && words.every((w) => text.includes(w));
  }).sort(newestFirst);
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summary(folders, files) {
  const photos = files.filter(isPhoto).length;
  const rest = files.length - photos;
  const parts = [folders && plural(folders, "folder"), photos && plural(photos, "photo"), rest && plural(rest, photos ? "other file" : "file")].filter(Boolean);
  const last = parts.pop();
  return parts.length ? `${parts.join(", ")} and ${last}` : last ?? "Empty";
}

export function shortDate(seconds, now = Date.now()) {
  if (seconds == null) return "";
  const d = new Date(seconds * 1000);
  const year = d.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year });
}

// What a share link shows: the folder `root` and the folders in it, without hidden files and with nothing above or
// beside it. `at` is the folder being looked at; one outside `root` counts as `root`. null when `root` is gone.
export function sharedView(index, items, root, at = root) {
  const top = index.folders.find((f) => f.id === root);
  if (!top) return null;
  const folders = [top, ...tree(index, root).filter((f) => f.id !== root)];
  const inside = new Set(folders.map((f) => f.id));
  const folder = inside.has(at) ? at : root;
  const files = place(items, index).filter((f) => !f.hidden && inside.has(f.folder));
  const above = trail(index, folder);
  const from = above.findIndex((f) => f.id === root);
  const crumbs = folder === root || from < 0 ? [] : [...above.slice(from), folders.find((f) => f.id === folder)];
  return { folder, folders, files, crumbs, subfolders: children(index, folder).filter((f) => inside.has(f.id)), here: filesIn(files, folder) };
}

// Whether a share of `folder` would show something other than what's on screen: the folder or what it holds isn't saved.
export function needsSave(base, draft, items, folder) {
  const shown = (index) => {
    const v = sharedView(index, items, folder);
    return v && JSON.stringify([v.folders.map((f) => [f.id, f.name, f.parent]), v.files.map((f) => [f.id, f.name, f.folder])]);
  };
  return shown(base) !== shown(draft);
}

// A share's place in the hash: share=<address>.<shared folder>, with .<folder> added when looking at one inside it.
export const shareHash = (owner, root, at = root) => `share=${owner}.${root}${at === root ? "" : `.${at}`}`;
// The link to hand out, on the address this page is served from.
export function shareLink(href, owner, root) {
  const url = new URL(href);
  url.search = "";
  url.hash = shareHash(owner, root);
  return url.href;
}
const SHARE = /^#share=([A-Za-z0-9_-]{43})\.([a-z0-9]{1,32})(?:\.([a-z0-9]{1,32}))?$/;

// The page's place, held in the URL's hash so Back works: #f=<folder id>, #upload or #upload=<folder id>, #hidden,
// #share=…, or none. A share link that can't be read stays a share, so it never opens the visitor's own files.
export function parseHash(hash = "") {
  if (hash.startsWith("#share=")) {
    const m = SHARE.exec(hash);
    return { hidden: false, folder: ROOT, share: m ? { owner: m[1], root: m[2], at: m[3] ?? m[2] } : { invalid: true } };
  }
  if (hash === "#hidden") return { hidden: true, folder: ROOT };
  const up = /^#upload(?:=([a-z0-9]{1,32}))?$/.exec(hash);
  if (up) return { hidden: false, folder: up[1] ?? ROOT, upload: true };
  return { hidden: false, folder: /^#f=([a-z0-9]{1,32})$/.exec(hash)?.[1] ?? ROOT };
}
