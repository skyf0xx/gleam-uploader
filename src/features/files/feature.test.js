// The index rules, and the drive's reads and saves against a fake arweave.net and a fake Gleam.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { itemId, itemOwner } from "../upload/logic.js";
import { INDEX_MAX, builtOn, decodeIndex, encodeIndex, latestIndex, saveIndex } from "./drive.js";
import { EMPTY, NewerIndex, ROOT, applyAll, autoView, changes, children, cover, filesIn, filesUnder, nameProblem, newFolderId, newest, needsSave, parseHash, parseIndex, place, search, shareHash, shareLink, sharedView, summary, trail, tree } from "./logic.js";
import { useShare } from "./share.js";
import { allFiles, useDrive } from "./store.js";

// The address of the key the fake Gleam below signs with.
const OWNER = await itemOwner(new Uint8Array(1044).fill(3));
const id = (c) => c.repeat(43);
const item = (c, over = {}) => ({ id: id(c), label: `File ${c}`, title: `File ${c}`, fileName: `${c}.jpg`, type: "image/jpeg", size: 1000, folder: "", time: 1700000000, pending: false, ...over });
const add = (fid, name, parent = ROOT) => ({ t: "addFolder", id: fid, name, parent });
const saved = (over = {}) => ({ ...EMPTY, seq: 1, savedAt: 10, ...over });

describe("changes to the index", () => {
  it("adds, renames and nests folders, and applying a folder twice adds it once", () => {
    const d = applyAll(EMPTY, [add("a", "Coast"), add("b", "Day two", "a"), add("a", "Coast"), { t: "renameFolder", id: "a", name: "Beach" }]);
    expect(d.folders.map((f) => f.name)).toEqual(["Beach", "Day two"]);
    expect(tree(d).map((f) => [f.name, f.depth])).toEqual([["Beach", 1], ["Day two", 2]]);
    expect(trail(d, "b").map((f) => f.name)).toEqual(["Beach"]);
    expect(EMPTY.folders).toEqual([]);
  });
  it("places a file by the index first, then its Folder tag, then nowhere", () => {
    const d = applyAll(EMPTY, [add("a", "A"), add("b", "B"), { t: "move", ids: [id("2")], to: "b" }, { t: "move", ids: [id("4")], to: ROOT }]);
    const at = place([item("1", { folder: "a" }), item("2", { folder: "a" }), item("3", { folder: "gone" }), item("4", { folder: "a" })], d);
    expect(at.map((f) => f.folder)).toEqual(["a", "b", ROOT, ROOT]);
  });
  it("moves a removed folder's files and folders up to its parent", () => {
    const d = applyAll(EMPTY, [add("a", "A"), add("b", "B", "a"), add("c", "C", "b"), { t: "move", ids: [id("1")], to: "b" }, { t: "removeFolder", id: "b", files: [id("1"), id("2")] }]);
    expect(place([item("1"), item("2", { folder: "b" })], d).map((f) => f.folder)).toEqual(["a", "a"]);
    expect(children(d, "a").map((f) => f.id)).toEqual(["c"]);
  });
  it("lists only real differences for the review", () => {
    const base = applyAll(EMPTY, [add("a", "A"), { t: "move", ids: [id("1")], to: "a" }]);
    const items = [item("1"), item("2")];
    const after = (...ops) => changes(base, applyAll(base, ops), items).map((r) => `${r.text}: ${r.note}`);
    expect(after({ t: "move", ids: [id("1")], to: ROOT }, { t: "move", ids: [id("1")], to: "a" })).toEqual([]);
    expect(after({ t: "move", ids: [id("2")], to: "a" }, { t: "rename", id: id("2"), name: "Sunset" }, { t: "hide", ids: [id("1")], hidden: true }))
      .toEqual(["File 1: hidden", "Sunset: to A", "Sunset: renamed"]);
    expect(after({ t: "removeFolder", id: "a", files: [id("1")] })).toEqual(["A: folder removed"]);
  });
  it("survives a loop and a missing parent in a damaged index", () => {
    const d = { ...EMPTY, folders: [{ id: "a", name: "A", parent: "b" }, { id: "b", name: "B", parent: "a" }, { id: "c", name: "C", parent: "zz" }] };
    expect(tree(d).map((f) => f.id)).toEqual(["c"]);
    expect(trail(d, "a")).toHaveLength(1);
  });
  it("refuses blank, long and repeated folder names", () => {
    const d = applyAll(EMPTY, [add("a", "Coast")]);
    expect(nameProblem(d, ROOT, " ")).toMatch(/name/);
    expect(nameProblem(d, ROOT, "x".repeat(101))).toMatch(/100/);
    expect(nameProblem(d, ROOT, "coast ")).toMatch(/already/);
    expect(nameProblem(d, ROOT, "Coast", "a")).toBe("");
    expect(nameProblem(d, "a", "Coast")).toBe("");
  });
});

describe("what the page shows", () => {
  const d = applyAll(EMPTY, [add("a", "A"), add("b", "B", "a"), { t: "hide", ids: [id("3")], hidden: true }]);
  const files = place([item("1", { folder: "a", time: 1 }), item("2", { folder: "b", time: 2 }), item("3", { folder: "a" }), item("4", { type: "text/plain" })], d);
  it("leaves hidden files out of folders, counts and search", () => {
    expect(filesIn(files, "a").map((f) => f.id)).toEqual([id("1")]);
    expect(filesUnder(files, d, "a").map((f) => f.id)).toEqual([id("2"), id("1")]);
    expect(search(files, "file").map((f) => f.id)).not.toContain(id("3"));
  });
  it("opens a folder that is mostly photos as an album, and the top level as a list", () => {
    expect(autoView("a", [item("1"), item("2"), item("3", { type: "text/plain" })])).toBe("album");
    expect(autoView("a", [item("1"), item("2", { type: "text/plain" })])).toBe("list");
    expect(autoView(ROOT, [item("1")])).toBe("list");
    expect(autoView("a", [])).toBe("list");
  });
  it("covers a folder with its lightest photos and skips ones too large to load", () => {
    expect(cover([item("1", { size: 5e6 }), item("2"), item("3", { size: 50e6 })]).map((f) => f.id)).toEqual([id("2"), id("1")]);
  });
  it("reads the place from the hash and sums up a folder", () => {
    expect(parseHash("#f=ab12")).toEqual({ hidden: false, folder: "ab12" });
    expect(parseHash("#hidden").hidden).toBe(true);
    expect(parseHash("#upload")).toMatchObject({ upload: true, folder: ROOT });
    expect(parseHash("#upload=ab12")).toMatchObject({ upload: true, folder: "ab12" });
    expect(parseHash("#f=<b>").folder).toBe(ROOT);
    expect(summary(1, [item("1"), item("2", { type: "text/plain" })])).toBe("1 folder, 1 photo and 1 other file");
    expect(summary(0, [item("1"), item("2", { type: "text/plain" })])).toBe("1 photo and 1 other file");
    expect(summary(2, [])).toBe("2 folders");
    expect(summary(0, [])).toBe("Empty");
  });
});

describe("the saved copy", () => {
  it("round-trips, keeps fields it doesn't know, and rejects what isn't an index", () => {
    const x = saved({ folders: [{ id: "a", name: "A", parent: "", access: "private" }], extra: 1 });
    expect(parseIndex(JSON.stringify(x))).toEqual(x);
    expect(parseIndex("<html>")).toBeNull();
    expect(parseIndex('{"v":1}')).toBeNull();
    expect(() => parseIndex('{"v":2}')).toThrow(NewerIndex);
  });
  it("takes the higher sequence number, then the later save", () => {
    const a = { id: "a", index: saved({ seq: 2, savedAt: 1 }) };
    const b = { id: "b", index: saved({ seq: 1, savedAt: 9 }) };
    const c = { id: "c", index: saved({ seq: 2, savedAt: 5 }) };
    expect(newest(a, b)).toBe(a);
    expect(newest(a, c)).toBe(c);
    expect(newest(null, b)).toBe(b);
  });
  it("compresses a large index and refuses one past the free limit", async () => {
    const big = (n) => saved({ files: Object.fromEntries(Array.from({ length: n }, () => [Array.from({ length: 5 }, newFolderId).join("").slice(0, 43), { in: newFolderId() }])) });
    const x = big(1600);
    const { bytes, type } = await encodeIndex(x);
    expect(type).toBe("application/gzip");
    expect(bytes.length).toBeLessThan(INDEX_MAX);
    expect(await decodeIndex(bytes)).toEqual(x);
    await expect(encodeIndex(big(6000))).rejects.toThrow(/Nothing was signed/);
  });
});

// A fake arweave.net: posted copies are served by id, and listed only when `listed` names them.
function arweave({ copies = {}, listed = Object.keys(copies), files = [], down = false } = {}) {
  const net = { copies, listed, down };
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (net.down) throw new Error("offline");
    if (String(url).includes("bundler")) return new Response("{}");
    if (String(url).endsWith("/graphql")) {
      const { variables } = JSON.parse(init.body);
      const index = variables.app === "Gleam Files Index";
      const edges = index
        ? net.listed.map((k) => ({ cursor: k, node: { id: k, block: null, tags: [{ name: "Seq", value: String(net.copies[k]?.seq ?? 9) }, { name: "Unix-Time", value: String(Math.floor(Date.now() / 1000)) }] } }))
        : files.map((n) => ({ cursor: n.id, node: n }));
      return new Response(JSON.stringify({ data: { transactions: { pageInfo: { hasNextPage: false }, edges } } }));
    }
    const k = String(url).split("/").pop();
    return net.copies[k] ? new Response(JSON.stringify(net.copies[k])) : new Response("", { status: 404 });
  }));
  return net;
}
const fakeGleam = (over = {}) => ({
  getActiveAddress: async () => OWNER,
  signDataItem: vi.fn(async ({ data }) => {
    const raw = new Uint8Array(1044 + data.length).fill(3);
    raw.set([1, 0]);
    raw.set(crypto.getRandomValues(new Uint8Array(512)), 2);
    raw.set(data, 1044);
    return raw;
  }),
  ...over,
});
const sent = (gleam, n = 0) => JSON.parse(new TextDecoder().decode(gleam.signDataItem.mock.calls[n][0].data));

afterEach(() => vi.unstubAllGlobals());

describe("reading and saving", () => {
  it("has no index for a new wallet, and the first save starts at 1", async () => {
    arweave();
    expect(await latestIndex(OWNER)).toBeNull();
    const gleam = fakeGleam();
    const post = vi.fn(async () => {});
    const out = await saveIndex({ owner: OWNER, ops: [add("a", "A")], known: null, gleam, post });
    expect(out.index).toMatchObject({ seq: 1, prev: null });
    expect(out.id).toBe(await itemId(post.mock.calls[0][0]));
    const tags = Object.fromEntries(gleam.signDataItem.mock.calls[0][0].tags.map((t) => [t.name, t.value]));
    expect(tags).toMatchObject({ "App-Name": "Gleam Files Index", Type: "index", Seq: "1", "Content-Type": "application/json" });
  });
  it("applies changes on top of what another device saved in the meantime", async () => {
    const mine = { id: id("m"), index: saved({ seq: 3 }) };
    const theirs = saved({ seq: 4, prev: id("m"), folders: [{ id: "t", name: "Theirs", parent: "" }] });
    arweave({ copies: { [id("t")]: theirs } });
    const gleam = fakeGleam();
    await saveIndex({ owner: OWNER, ops: [add("a", "Mine")], known: mine, gleam, post: async () => {} });
    expect(sent(gleam)).toMatchObject({ seq: 5, prev: id("t") });
    expect(sent(gleam).folders.map((f) => f.name)).toEqual(["Theirs", "Mine"]);
  });
  it("builds on this browser's own last save while arweave.net doesn't list it yet", async () => {
    arweave({ copies: { [id("x")]: saved({ seq: 1 }) } });
    const gleam = fakeGleam();
    await saveIndex({ owner: OWNER, ops: [add("a", "A")], known: { id: id("y"), index: saved({ seq: 2, folders: [{ id: "k", name: "Kept", parent: "" }] }) }, gleam, post: async () => {} });
    expect(sent(gleam)).toMatchObject({ seq: 3, prev: id("y") });
    expect(sent(gleam).folders).toHaveLength(2);
  });
  it.each([
    ["arweave.net is unreachable", { down: true }],
    ["the newest copy is listed but not served", { listed: [id("z")] }],
    ["the newest copy is from a newer version", { copies: { [id("n")]: { v: 2, seq: 9 } } }],
    ["no saved copy is readable", { copies: { [id("n")]: { junk: true } } }],
  ])("signs nothing when %s", async (_, state) => {
    arweave(state);
    const gleam = fakeGleam();
    await expect(saveIndex({ owner: OWNER, ops: [add("a", "A")], known: null, gleam, post: async () => {} })).rejects.toThrow();
    expect(gleam.signDataItem).not.toHaveBeenCalled();
  });
});

describe("two devices saving at once", () => {
  const load = () => useDrive.getState().load(OWNER);
  beforeEach(() => {
    const kept = new Map();
    vi.stubGlobal("localStorage", { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });
    useDrive.getState().reset();
  });
  const saveMine = async () => {
    const net = arweave();
    await load();
    useDrive.getState().act(add("a", "Mine"));
    expect(await useDrive.getState().save(fakeGleam())).toBe(true);
    return net;
  };
  const theirs = (over) => saved({ seq: 1, savedAt: Date.now() / 1000 + 60, folders: [{ id: "t", name: "Theirs", parent: "" }], ...over });
  it("puts changes back when a save that never saw them wins", async () => {
    const net = await saveMine();
    net.copies[id("t")] = theirs();
    net.listed = [id("t")];
    await useDrive.getState().refresh();
    const s = useDrive.getState();
    expect(s.base.id).toBe(id("t"));
    expect(s).toMatchObject({ recovered: true, sent: null });
    expect(applyAll(s.base.index, s.ops).folders.map((f) => f.name)).toEqual(["Theirs", "Mine"]);
  });
  it("leaves them alone when the winner was built on them", async () => {
    const net = await saveMine();
    const { base } = useDrive.getState();
    net.copies[id("m")] = theirs({ seq: 2, prev: base.id });
    net.copies[id("t")] = theirs({ seq: 3, prev: id("m") });
    net.listed = [id("t")];
    await useDrive.getState().refresh();
    expect(useDrive.getState()).toMatchObject({ ops: [], recovered: false, sent: null });
    expect(await builtOn({ id: id("t"), index: net.copies[id("t")] }, { id: id("zz"[0]), seq: 1 })).toBe(false);
  });
  it("throws away a save signed by another wallet", async () => {
    arweave();
    const post = vi.fn();
    await expect(saveIndex({ owner: id("w"), ops: [add("a", "A")], known: null, gleam: fakeGleam(), post })).rejects.toThrow(/different wallet/);
    expect(post).not.toHaveBeenCalled();
  });
});

describe("the store", () => {
  const node = (c, tags = []) => ({ id: id(c), data: { size: "1000" }, block: null, tags: [{ name: "Title", value: `File ${c}` }, { name: "Content-Type", value: "image/png" }, ...tags] });
  beforeEach(() => {
    const kept = new Map();
    vi.stubGlobal("localStorage", { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) });
    useDrive.getState().reset();
  });
  it("reads files with their Folder tag, and drops changes that cancel out", async () => {
    arweave({ files: [node("1", [{ name: "Folder", value: "a" }]), node("2")] });
    await useDrive.getState().load(OWNER);
    const s = useDrive.getState();
    expect([s.files, s.folders]).toEqual(["loaded", "loaded"]);
    expect(allFiles(s).map((f) => f.folder)).toEqual(["a", ""]);
    s.act({ t: "hide", ids: [id("1")], hidden: true });
    expect(useDrive.getState().ops).toHaveLength(1);
    s.act({ t: "hide", ids: [id("1")], hidden: false });
    expect(useDrive.getState().ops).toEqual([]);
  });
  it("keeps unsaved changes and new uploads through a reload", async () => {
    arweave({ files: [node("1")] });
    await useDrive.getState().load(OWNER);
    useDrive.getState().act(add("a", "A"));
    useDrive.getState().addRecent([item("9", { time: Date.now() / 1000, preview: "blob:x" })]);
    useDrive.getState().reset();
    await useDrive.getState().load(OWNER);
    expect(useDrive.getState().ops).toHaveLength(1);
    expect(allFiles(useDrive.getState()).map((f) => f.id)).toEqual([id("9"), id("1")]);
    expect(useDrive.getState().recent[0].preview).toBeUndefined();
  });
  it("keeps the changes when Gleam is cancelled or on another wallet", async () => {
    arweave();
    await useDrive.getState().load(OWNER);
    useDrive.getState().act(add("a", "A"));
    expect(await useDrive.getState().save(fakeGleam({ signDataItem: async () => { throw new Error("User rejected"); } }))).toBe(false);
    expect(useDrive.getState()).toMatchObject({ saving: false, saveError: expect.stringMatching(/Cancelled.*still here/) });
    const other = fakeGleam({ getActiveAddress: async () => id("q") });
    expect(await useDrive.getState().save(other)).toBe(false);
    expect(other.signDataItem).not.toHaveBeenCalled();
    expect(useDrive.getState().ops).toHaveLength(1);
  });
});

describe("a share link", () => {
  const root = "trip";
  const d = applyAll(EMPTY, [add("top", "Private parent"), add(root, "Trip", "top"), add("day", "Day", root), add("eve", "Evening", "day"), add("side", "Sibling", "top"), { t: "hide", ids: [id("3")], hidden: true }]);
  const items = [item("1", { folder: root }), item("2", { folder: "eve" }), item("3", { folder: root }), item("4", { folder: "top" }), item("5", { folder: "side" }), item("6")];

  it("is read from the hash, and a damaged one stays a share", () => {
    expect(parseHash(`#${shareHash(OWNER, root)}`).share).toEqual({ owner: OWNER, root, at: root });
    expect(parseHash(`#${shareHash(OWNER, root, "day")}`).share).toEqual({ owner: OWNER, root, at: "day" });
    for (const bad of ["", "x.y", `${OWNER}`, `${OWNER}.`, `${OWNER}.<b>`, `${OWNER.slice(1)}.trip`, `${OWNER}.trip.day.eve`]) {
      expect(parseHash(`#share=${bad}`).share).toEqual({ invalid: true });
    }
    expect(parseHash("#f=trip").share).toBeUndefined();
  });
  it("builds the link on the address the page is served from", () => {
    expect(shareLink("https://x.arweave.net/abc/files?q=1#f=trip", OWNER, root)).toBe(`https://x.arweave.net/abc/files#share=${OWNER}.trip`);
  });
  it("shows the folder and what's in it, without hidden files or anything above or beside", () => {
    const v = sharedView(d, items, root);
    expect(v.files.map((f) => f.id)).toEqual([id("1"), id("2")]);
    expect(v.here.map((f) => f.id)).toEqual([id("1")]);
    expect(v.subfolders.map((f) => f.name)).toEqual(["Day"]);
    expect(v.folders.map((f) => f.name)).toEqual(["Trip", "Day", "Evening"]);
    expect(v.crumbs).toEqual([]);
  });
  it("starts the breadcrumb at the shared folder", () => {
    expect(sharedView(d, items, root, "eve").crumbs.map((f) => f.name)).toEqual(["Trip", "Day", "Evening"]);
  });
  it("won't look above or beside the shared folder", () => {
    for (const at of ["top", "side", "nope", ROOT]) expect(sharedView(d, items, root, at).folder).toBe(root);
  });
  it("says when the folder is gone", () => {
    expect(sharedView(applyAll(d, [{ t: "removeFolder", id: root, files: [] }]), items, root)).toBeNull();
  });
  it("asks for a save when what it would show isn't saved", () => {
    const check = (...ops) => needsSave(d, applyAll(d, ops), items, root);
    expect(check()).toBe(false);
    expect(check({ t: "rename", id: id("5"), name: "Elsewhere" }, add("new", "Other", "top"))).toBe(false);
    expect(check({ t: "renameFolder", id: root, name: "Holiday" })).toBe(true);
    expect(check(add("new", "New", "day"))).toBe(true);
    expect(check({ t: "move", ids: [id("6")], to: "eve" })).toBe(true);
    expect(check({ t: "move", ids: [id("1")], to: ROOT })).toBe(true);
    expect(check({ t: "hide", ids: [id("2")], hidden: true })).toBe(true);
    expect(check({ t: "rename", id: id("1"), name: "Sunset" })).toBe(true);
    expect(needsSave(EMPTY, d, items, root)).toBe(true);
  });
});

describe("loading a shared folder", () => {
  const copy = saved({ folders: [{ id: "a", name: "A", parent: "" }] });
  const node = (c) => ({ id: id(c), data: { size: "1000" }, block: null, tags: [{ name: "Folder", value: "a" }] });
  // A fake whose listing answers page by page; a page that is null fails.
  const pages = (...list) => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      if (!String(url).endsWith("/graphql")) return new Response(JSON.stringify(copy));
      if (JSON.parse(init.body).variables.app === "Gleam Files Index") {
        return new Response(JSON.stringify({ data: { transactions: { edges: [{ node: { id: id("i"), block: null, tags: [] } }] } } }));
      }
      const page = list[n++];
      if (!page) return new Response("", { status: 502 });
      return new Response(JSON.stringify({ data: { transactions: { pageInfo: { hasNextPage: n < list.length }, edges: page.map((x) => ({ cursor: x.id, node: x })) } } }));
    }));
  };
  const load = async () => {
    await useShare.getState().load(OWNER);
    return useShare.getState();
  };

  it("reads the newest index and every page of files, with no wallet", async () => {
    pages([node("1")], [node("2")]);
    vi.stubGlobal("gleam", undefined);
    const s = await load();
    expect(s).toMatchObject({ status: "loaded", error: "" });
    expect(sharedView(s.index, s.items, "a").here).toHaveLength(2);
  });
  it("is not complete when a later page fails", async () => {
    pages([node("1")], null);
    const s = await load();
    expect(s).toMatchObject({ status: "error", error: "arweave.net answered 502." });
    expect(s.items).toHaveLength(1);
  });
  it("tells a wallet with no saved index apart from a failure", async () => {
    arweave();
    expect(await load()).toMatchObject({ status: "loaded", index: null });
    arweave({ down: true });
    expect(await load()).toMatchObject({ status: "error", error: "Couldn't reach arweave.net." });
    expect(useShare.getState().index).toBeUndefined();
  });
  it("words an owner's error for a visitor", async () => {
    arweave({ listed: [id("z")] });
    expect((await load()).error).not.toMatch(/your/i);
  });
});
