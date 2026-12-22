// The query, the checked parse, the row fields and the paging store with a fake arweave.net.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_NAME, GRAPHQL, PAGE_SIZE, buildQuery, collapseCopies, fileKind, filterItems, formatDate, formatFull, groupItems, hasThumb, groupLabel, newIds, parsePage, pendingNote, rowTime, summarize, shortForms, shortHost, timeAgo, titleOf, toItem } from "./logic.js";
import { fetchPage, useUploads } from "./store.js";

const OWNER = "a".repeat(43);
const OTHER = "b".repeat(43);

const node = (id, over = {}) => ({
  id,
  data: { size: "1234" },
  tags: [
    { name: "App-Name", value: "Gleam Upload" },
    { name: "File-Name", value: `${id}.png` },
    { name: "Title", value: `Title ${id}` },
    { name: "Unix-Time", value: "1700000000" },
  ],
  block: { timestamp: 1700000500, height: 100 },
  bundledIn: null,
  ...over,
});
const page = (nodes, hasNextPage = false) => ({
  data: { transactions: { pageInfo: { hasNextPage }, edges: nodes.map((n) => ({ cursor: `c-${n.id}`, node: n })) } },
});
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

describe("buildQuery", () => {
  it("asks for this owner's Gleam Upload items, newest block first", () => {
    const q = buildQuery(OWNER);
    expect(q.variables).toEqual({ owner: OWNER, app: APP_NAME, first: PAGE_SIZE, after: null });
    expect(APP_NAME).toBe("Gleam Upload");
    expect(PAGE_SIZE).toBe(20);
    expect(q.query).toContain("owners: [$owner]");
    expect(q.query).toContain('name: "App-Name", values: [$app]');
    expect(q.query).toContain("sort: HEIGHT_DESC");
    expect(q.query).toContain("bundledIn { id }");
    expect(q.query).toContain("hasNextPage");
  });
  it("carries the cursor of the page before", () => {
    expect(buildQuery(OWNER, "c-9").variables.after).toBe("c-9");
  });
  it("refuses a missing address", () => {
    expect(() => buildQuery("")).toThrow(/address/);
    expect(() => buildQuery(null)).toThrow(/address/);
  });
});

describe("parsePage", () => {
  it("maps tags to title, file name and time", () => {
    const { items, hasNext, cursor } = parsePage(page([node("x1"), node("x2")], true));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ id: "x1", title: "Title x1", fileName: "x1.png", label: "Title x1", size: 1234, time: 1700000500, pending: false, bundle: null });
    expect(hasNext).toBe(true);
    expect(cursor).toBe("c-x2");
  });
  it("marks an item with no block as pending and uses its Unix-Time tag", () => {
    const [item] = parsePage(page([node("p", { block: null })])).items;
    expect(item.pending).toBe(true);
    expect(item.time).toBe(1700000000);
  });
  it("keeps the bundle of a paid item", () => {
    const [item] = parsePage(page([node("b", { bundledIn: { id: "bundle1" } })])).items;
    expect(item.bundle).toBe("bundle1");
  });
  it("has no time when a pending item carries a bad Unix-Time", () => {
    const tags = [{ name: "Unix-Time", value: "soon" }];
    expect(toItem(node("t", { block: null, tags })).time).toBeNull();
  });
  it("accepts an empty page with no cursor", () => {
    expect(parsePage(page([]))).toEqual({ items: [], hasNext: false, cursor: null });
  });
  it("reports a GraphQL error", () => {
    expect(() => parsePage({ errors: [{ message: "rate limited" }] })).toThrow(/rate limited/);
  });
  it.each([
    ["null", null],
    ["a string", "<html>"],
    ["no data", {}],
    ["no pageInfo", { data: { transactions: { edges: [] } } }],
    ["a node with no id", page([{ ...node("x"), id: undefined }])],
    ["tags that aren't a list", page([{ ...node("x"), tags: "no" }])],
    ["a negative size", page([node("x", { data: { size: "-5" } })])],
  ])("rejects a malformed response: %s", (_, raw) => {
    expect(() => parsePage(raw)).toThrow();
  });
});

describe("row fields", () => {
  it("falls back from Title to File-Name to the id", () => {
    expect(titleOf({ title: "T", fileName: "f.txt", id: "i" })).toBe("T");
    expect(titleOf({ title: "", fileName: "f.txt", id: "i" })).toBe("f.txt");
    expect(titleOf({ title: "", fileName: "", id: "i" })).toBe("i");
  });
  it("applies the chain to parsed nodes, ignoring blank tags", () => {
    const named = toItem(node("n", { tags: [{ name: "Title", value: "  " }, { name: "File-Name", value: "doc.pdf" }] }));
    expect(named.label).toBe("doc.pdf");
    expect(toItem(node("bare", { tags: [] })).label).toBe("bare");
  });
  it("formats the date in UTC, empty when unknown", () => {
    expect(formatDate(1700000500)).toBe("2023-11-14");
    expect(formatDate(null)).toBe("");
  });
  it("words the age of an upload", () => {
    const now = 1_700_000_000_000;
    const ago = (s) => timeAgo(1_700_000_000 - s, now);
    expect(ago(10)).toBe("just now");
    expect(ago(60)).toBe("1 minute ago");
    expect(ago(3 * 3600)).toBe("3 hours ago");
    expect(ago(86400)).toBe("yesterday");
    expect(ago(5 * 86400)).toBe("5 days ago");
    expect(ago(40 * 86400)).toBe("last month");
    expect(ago(800 * 86400)).toBe("2 years ago");
    expect(timeAgo(null)).toBe("");
  });
  it("words how long a pending item has left", () => {
    const now = 1_700_000_000_000;
    const at = (s) => pendingNote(1_700_000_000 - s, now);
    expect(at(0)).toBe("About 20 min left");
    expect(at(5 * 60 + 30)).toBe("About 15 min left");
    expect(at(19 * 60 + 30)).toBe("Any minute now");
    expect(at(40 * 60)).toBe("Any minute now");
    expect(at(3 * 3600)).toBe("Taking longer than usual");
    expect(pendingNote(null, now)).toBe("Confirming");
  });
  it("gives a full date for the hover title, empty when unknown", () => {
    expect(formatFull(1700000500)).toMatch(/2023/);
    expect(formatFull(null)).toBe("");
  });
  it("has no size when the node lacks data", () => {
    expect(toItem(node("s", { data: null })).size).toBeNull();
  });
});

describe("file tiles", () => {
  it("reads the Content-Type tag, lower-cased, empty when missing", () => {
    const n = node("t");
    n.tags.push({ name: "Content-Type", value: "Image/PNG" });
    expect(toItem(n).type).toBe("image/png");
    expect(toItem(node("u")).type).toBe("");
  });
  it("names the kind and a short label from the type and file name", () => {
    expect(fileKind("image/svg+xml", "gleam.svg")).toEqual({ kind: "image", label: "SVG" });
    expect(fileKind("application/pdf", "")).toEqual({ kind: "doc", label: "PDF" });
    expect(fileKind("application/zip", "a.zip")).toEqual({ kind: "archive", label: "ZIP" });
    expect(fileKind("video/mp4", "clip.mp4").kind).toBe("video");
    expect(fileKind("audio/mpeg", "song.mp3").kind).toBe("audio");
    expect(fileKind("text/markdown", "notes.markdown")).toEqual({ kind: "doc", label: "MARK" });
    expect(fileKind("", "")).toEqual({ kind: "other", label: "FILE" });
  });
  it("previews only images up to the size cap", () => {
    expect(hasThumb({ type: "image/png", size: 1000 })).toBe(true);
    expect(hasThumb({ type: "image/png", size: 2_000_000 })).toBe(false);
    expect(hasThumb({ type: "image/png", size: null })).toBe(false);
    expect(hasThumb({ type: "application/pdf", size: 10 })).toBe(false);
  });
});

describe("new uploads from the uploader", () => {
  const id = (c) => c.repeat(43);
  it("reads the ids after #new=, dropping anything that isn't an id", () => {
    expect(newIds(`#new=${id("a")},${id("b")}`)).toEqual([id("a"), id("b")]);
    expect(newIds(`#x=1&new=${id("c")},nope`)).toEqual([id("c")]);
    expect(newIds("")).toEqual([]);
    expect(newIds("#other")).toEqual([]);
  });
});

describe("repeat uploads", () => {
  it("folds same-name, same-size rows under the first, keeping order", () => {
    const rows = [
      { id: "1", label: "Gleam", fileName: "gleam.svg", size: 1650 },
      { id: "2", label: "Camera", fileName: "cam.svg", size: 133000 },
      { id: "3", label: "Gleam again", fileName: "gleam.svg", size: 1650 },
      { id: "4", label: "Gleam", fileName: "gleam.svg", size: 1700 },
      { id: "5", label: "Gleam", fileName: "gleam.svg", size: 1650 },
    ];
    const out = collapseCopies(rows);
    expect(out.map((r) => [r.id, r.copies.map((c) => c.id)])).toEqual([["1", ["3", "5"]], ["2", []], ["4", []]]);
    expect(rows[0].copies).toBeUndefined();
  });
  it("never folds rows with no size", () => {
    const rows = [{ id: "1", label: "a", fileName: "a", size: null }, { id: "2", label: "a", fileName: "a", size: null }];
    expect(collapseCopies(rows)).toHaveLength(2);
  });
});

describe("search", () => {
  const rows = [
    { id: "1", label: "Gleam logo", fileName: "gleam.svg" },
    { id: "2", label: "AJ Digital Camera", fileName: "AJ_Digital_Camera.svg" },
    { id: "3", label: "notes.txt", fileName: "notes.txt" },
  ];
  it("matches every word against the title and file name, case ignored", () => {
    expect(filterItems(rows, "SVG").map((i) => i.id)).toEqual(["1", "2"]);
    expect(filterItems(rows, " digital  camera ").map((i) => i.id)).toEqual(["2"]);
    expect(filterItems(rows, "gleam camera")).toEqual([]);
  });
  it("returns every row for a blank query", () => {
    expect(filterItems(rows, "  ")).toBe(rows);
  });
});

describe("date sections", () => {
  const at = (...a) => new Date(...a).getTime() / 1000;
  const now = new Date(2026, 11, 22, 15, 0).getTime();
  const row = (id, time, pending = false) => ({ id, time, pending, size: 100 });

  it("labels a row by the viewer's calendar day, pending and undated apart", () => {
    expect(groupLabel(row("a", at(2026, 11, 22, 0, 5)), now)).toBe("Today");
    expect(groupLabel(row("b", at(2026, 11, 21, 23, 59)), now)).toBe("Yesterday");
    expect(groupLabel(row("c", at(2026, 11, 16, 9, 0)), now)).toBe("This week");
    expect(groupLabel(row("d", at(2026, 11, 15, 23, 0)), now)).toBe("December 2026");
    expect(groupLabel(row("e", at(2025, 10, 3)), now)).toBe("November 2025");
    expect(groupLabel(row("f", at(2026, 11, 22, 14, 0), true), now)).toBe("Pending");
    expect(groupLabel(row("g", null), now)).toBe("Undated");
  });

  it("puts pending rows on top and keeps list order inside each section", () => {
    const groups = groupItems([
      row("a", at(2026, 11, 22, 14, 0)),
      row("p", at(2026, 11, 22, 14, 30), true),
      row("b", at(2026, 11, 22, 9, 0)),
      row("c", at(2026, 11, 21, 9, 0)),
    ], now);
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ["Pending", ["p"]], ["Today", ["a", "b"]], ["Yesterday", ["c"]],
    ]);
    expect(groupItems([], now)).toEqual([]);
  });

  it("words the row time for its section", () => {
    const t = at(2026, 11, 22, 14, 0);
    expect(rowTime(row("a", t), "Pending", now)).toBe("1 hour ago");
    expect(rowTime(row("a", t), "Today", now)).toMatch(/\d/);
    expect(rowTime(row("a", t), "This week", now)).toMatch(/^\S+ .*\d/);
    expect(rowTime(row("a", t), "December 2026", now)).toMatch(/22/);
    expect(rowTime(row("a", null), "Undated", now)).toBe("");
  });

  it("totals the files, bytes and pending rows", () => {
    expect(summarize([row("a", 1), { ...row("b", 1, true), size: null }, row("c", 1)])).toEqual({ count: 3, bytes: 200, pending: 1 });
  });
});

describe("fetchPage", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("posts the query as JSON to the GraphQL endpoint", async () => {
    const fake = vi.fn(async () => reply(page([node("a")])));
    vi.stubGlobal("fetch", fake);
    await fetchPage(OWNER, "c-1");
    const [url, init] = fake.mock.calls[0];
    expect(url).toBe(GRAPHQL);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body).variables).toMatchObject({ owner: OWNER, after: "c-1" });
  });
  it("fails loudly on a bad status, a network error and a body that isn't JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({}, 503)));
    await expect(fetchPage(OWNER, null)).rejects.toThrow(/503/);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(fetchPage(OWNER, null)).rejects.toThrow(/Couldn't reach arweave.net: offline/);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("x"); } })));
    await expect(fetchPage(OWNER, null)).rejects.toThrow(/unexpected/);
  });
});

describe("uploads store", () => {
  beforeEach(() => useUploads.getState().reset());
  afterEach(() => vi.unstubAllGlobals());

  it("loads the first page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(page([node("a"), node("b")], true))));
    const p = useUploads.getState().load(OWNER);
    expect(useUploads.getState().status).toBe("loading");
    await p;
    const s = useUploads.getState();
    expect(s.status).toBe("loaded");
    expect(s.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(s.hasNext).toBe(true);
  });

  it("appends the next page using the last cursor", async () => {
    const fake = vi.fn()
      .mockResolvedValueOnce(reply(page([node("a"), node("b")], true)))
      .mockResolvedValueOnce(reply(page([node("c")], false)));
    vi.stubGlobal("fetch", fake);
    await useUploads.getState().load(OWNER);
    await useUploads.getState().more();
    expect(JSON.parse(fake.mock.calls[1][1].body).variables.after).toBe("c-b");
    const s = useUploads.getState();
    expect(s.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(s.hasNext).toBe(false);
    await s.more();
    expect(fake).toHaveBeenCalledTimes(2);
  });

  it("shows an error, never an empty list, and retries the first page", async () => {
    const fake = vi.fn().mockResolvedValueOnce(reply({}, 500)).mockResolvedValueOnce(reply(page([node("a")])));
    vi.stubGlobal("fetch", fake);
    await useUploads.getState().load(OWNER);
    expect(useUploads.getState()).toMatchObject({ status: "error", items: [] });
    expect(useUploads.getState().error).toMatch(/500/);
    await useUploads.getState().retry();
    expect(useUploads.getState()).toMatchObject({ status: "loaded", error: "" });
    expect(useUploads.getState().items).toHaveLength(1);
  });

  it("keeps the loaded rows when a later page fails, and retries that page", async () => {
    const fake = vi.fn()
      .mockResolvedValueOnce(reply(page([node("a")], true)))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(reply(page([node("b")])));
    vi.stubGlobal("fetch", fake);
    await useUploads.getState().load(OWNER);
    await useUploads.getState().more();
    expect(useUploads.getState()).toMatchObject({ status: "error" });
    expect(useUploads.getState().items).toHaveLength(1);
    await useUploads.getState().retry();
    expect(useUploads.getState().items.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("resets for a new address and drops a late answer for the old one", async () => {
    let release;
    const slow = new Promise((r) => (release = r));
    const fake = vi.fn()
      .mockImplementationOnce(async () => { await slow; return reply(page([node("old")])); })
      .mockResolvedValueOnce(reply(page([node("new")])));
    vi.stubGlobal("fetch", fake);
    const first = useUploads.getState().load(OWNER);
    await useUploads.getState().load(OTHER);
    release();
    await first;
    const s = useUploads.getState();
    expect(s.address).toBe(OTHER);
    expect(s.items.map((i) => i.id)).toEqual(["new"]);
    expect(JSON.parse(fake.mock.calls[1][1].body).variables.owner).toBe(OTHER);
  });

  it("refreshes the rows in place, turning a pending item confirmed, and adds new ones on top", async () => {
    const fake = vi.fn()
      .mockResolvedValueOnce(reply(page([node("a", { block: null }), node("b")], true)))
      .mockResolvedValueOnce(reply(page([node("c")])))
      .mockResolvedValueOnce(reply(page([node("new"), node("a"), node("b")])));
    vi.stubGlobal("fetch", fake);
    await useUploads.getState().load(OWNER);
    await useUploads.getState().more();
    expect(useUploads.getState().items[0].pending).toBe(true);
    await useUploads.getState().refresh();
    expect(JSON.parse(fake.mock.calls[2][1].body).variables.after).toBeNull();
    const s = useUploads.getState();
    expect(s.items.map((i) => i.id)).toEqual(["new", "a", "b", "c"]);
    expect(s.items[1].pending).toBe(false);
    expect(s.hasNext).toBe(false);
  });

  it("keeps the rows when a refresh fails, and skips it unless loaded", async () => {
    const fake = vi.fn().mockResolvedValueOnce(reply(page([node("a", { block: null })]))).mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", fake);
    await useUploads.getState().refresh();
    expect(fake).not.toHaveBeenCalled();
    await useUploads.getState().load(OWNER);
    await useUploads.getState().refresh();
    expect(useUploads.getState()).toMatchObject({ status: "loaded", error: "" });
    expect(useUploads.getState().items[0].pending).toBe(true);
  });

  it("clears everything on reset", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(page([node("a")]))));
    await useUploads.getState().load(OWNER);
    useUploads.getState().reset();
    expect(useUploads.getState()).toMatchObject({ address: null, items: [], status: "idle" });
  });
});

describe("short offset links", () => {
  it("picks the shortest form that lands inside the item", () => {
    expect(shortForms("393364563599702", "1909")[0]).toBe("393364563600k");
    expect(shortForms("1000", "1")).toEqual(["1k", "1000"]);
    expect(shortForms("1001", "5")).toEqual(["1001"]);
  });

  it("reads the placement headers, and gives null before the item is in a block", async () => {
    const headers = { offset: "393364563599702", "header-length": "1109", "data-length": "800" };
    const ok = vi.fn(async () => ({ ok: true, headers: { get: (k) => headers[k] ?? null } }));
    expect(await shortHost("ID", ok)).toBe("393364563600k.arweave.net");
    expect(ok.mock.calls[0][0]).toBe("https://arweave.net/~arweave@2.9/raw=ID");
    expect(await shortHost("ID", async () => ({ ok: false, headers: { get: () => null } }))).toBeNull();
    expect(await shortHost("ID", async () => { throw new Error("offline"); })).toBeNull();
  });
});
