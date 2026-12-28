// The query and the checked parse of a wallet's files.
import { describe, expect, it } from "vitest";
import { APP_NAME } from "../upload/logic.js";
import { PAGE_SIZE, buildQuery, fileKind, parsePage, toItem } from "./arweave.js";

const OWNER = "a".repeat(43);
const OTHER = "b".repeat(43);

const node = (id, over = {}) => ({
  id,
  data: { size: "1234" },
  tags: [
    { name: "App-Name", value: "Gleam Files" },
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

describe("buildQuery", () => {
  it("asks for this owner's Gleam Files items, newest block first", () => {
    const q = buildQuery(OWNER);
    expect(q.variables).toEqual({ owner: OWNER, app: "Gleam Files", first: PAGE_SIZE, after: null });
    expect(PAGE_SIZE).toBe(100);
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

describe("fileKind", () => {
  it("names a file's kind and labels it by extension, else subtype", () => {
    expect(fileKind("image/png", "a.png")).toEqual({ kind: "image", label: "PNG" });
    expect(fileKind("application/zip", "")).toEqual({ kind: "archive", label: "ZIP" });
    expect(fileKind()).toEqual({ kind: "other", label: "FILE" });
  });
});
