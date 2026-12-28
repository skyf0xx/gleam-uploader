// Pure rules, the send flow with a fake Gleam, the store and the network helpers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Arweave from "arweave";
import { ArweaveSigner, createData, unbundleData } from "@dha-team/arbundles";
import {
  FREE_LIMIT, UNCONFIRMED, approvalText, tagRowError, buildTags, cleanCustomTags, contentType, endsWith, itemOwner, keyAddress, formatAr, formatSize, gleamInstallUrl, goesToFiles, isFree,
  IMPLIED, LICENSES, UDL, bundleBytes, isRejection, itemId, niceTitle, paidTotal, partitionFiles, planTags, priceLabel, rowHeight, shortAddress, tagProblem, totalsText,
} from "./logic.js";
import * as net from "./net.js";
import { sendBatch } from "./send.js";
import { makeRow, useUpload } from "./store.js";
import { useWallet } from "./wallet.js";

const file = (name, size, extra = {}) => ({ name, size, lastModified: 1, type: "", arrayBuffer: async () => new Uint8Array(size).fill(7).buffer, ...extra });
const row = (over) => ({ key: over.name ?? "k", name: "a", size: 10, type: "text/plain", free: true, title: "", status: "ready", ...over });

describe("free and paid split", () => {
  it("is free at exactly 100,000 bytes and paid one byte over", () => {
    expect(FREE_LIMIT).toBe(100000);
    expect(isFree(100000)).toBe(true);
    expect(isFree(100001)).toBe(false);
  });
});

describe("formatting", () => {
  it("formats sizes", () => {
    expect(formatSize(999)).toBe("999 B");
    expect(formatSize(1000)).toBe("1 KB");
    expect(formatSize(100000)).toBe("100 KB");
    expect(formatSize(1536000)).toBe("1.54 MB");
    expect(formatSize(12_000_000)).toBe("12 MB");
  });
  it("formats winston as AR, rounding up to 6 decimals", () => {
    expect(formatAr("3000000000")).toBe("0.003 AR");
    expect(formatAr(1500000000000n)).toBe("1.5 AR");
    expect(formatAr("1")).toBe("0.000001 AR");
    expect(formatAr("0")).toBe("0 AR");
    expect(formatAr("1000000000001")).toBe("1.000001 AR");
  });
  it("grows row height on a log scale between 56 and 132", () => {
    expect(rowHeight(10)).toBe(56);
    expect(rowHeight(1000)).toBe(56);
    expect(rowHeight(100_000_000)).toBe(132);
    expect(rowHeight(5e9)).toBe(132);
    expect(rowHeight(100_000)).toBeGreaterThan(rowHeight(1000));
    expect(rowHeight(10_000_000)).toBeGreaterThan(rowHeight(100_000));
  });
  it("shortens an address", () => {
    expect(shortAddress("-ZG-pCabcdefghijklmnopqrstuvwxyzSNCyh1c")).toBe("-ZG-p…h1c");
  });
  it("picks the Gleam install link by device", () => {
    expect(gleamInstallUrl("Mozilla/5.0 (Macintosh)", "https://x.test/")).toBe("https://gleamwallet.app/download");
    expect(gleamInstallUrl("Mozilla/5.0 (iPhone)", "https://x.test/a b")).toBe("https://open.gleamwallet.app/browse?url=https%3A%2F%2Fx.test%2Fa%20b");
  });
});

describe("prices and totals", () => {
  const free = row({ name: "f", free: true });
  const ok = row({ name: "p1", free: false, price: { state: "ok", winston: "3000000000" } });
  const ok2 = row({ name: "p2", free: false, price: { state: "ok", winston: "1500000000" } });
  const loading = row({ name: "p3", free: false, price: { state: "loading" } });
  const bad = row({ name: "p4", free: false, price: { state: "error" } });

  it("labels each row", () => {
    expect(priceLabel(free)).toBe("Free");
    expect(priceLabel(ok)).toBe("0.003 AR");
    expect(priceLabel(loading)).toBe("…");
    expect(priceLabel(bad)).toBe("Price unavailable");
  });
  it("omits the AR part when every file is free", () => {
    expect(totalsText([free])).toBe("1 file · 1 free");
    expect(totalsText([free, row({ name: "g" })])).toBe("2 files · 2 free");
  });
  it("sums paid prices", () => {
    expect(totalsText([free, ok, ok2])).toBe("3 files · 1 free · 0.0045 AR");
    expect(paidTotal([ok, ok2]).winston).toBe(4500000000n);
  });
  it("never guesses a total it cannot compute", () => {
    expect(totalsText([free, ok, loading])).toBe("3 files · 1 free · price loading…");
    expect(totalsText([free, ok, bad])).toBe("3 files · 1 free · price unavailable");
    expect(paidTotal([ok, bad]).winston).toBeNull();
  });
});

describe("content type", () => {
  it("uses the file's type, then the extension, then octet-stream", () => {
    expect(contentType({ name: "a.bin", type: "image/png" })).toBe("image/png");
    expect(contentType({ name: "a.PNG", type: "" })).toBe("image/png");
    expect(contentType({ name: "notes.md", type: "" })).toBe("text/markdown");
    expect(contentType({ name: "mystery", type: "" })).toBe("application/octet-stream");
  });
});

describe("tags", () => {
  it("builds the automatic tags in order and skips empty ones", () => {
    expect(buildTags({ type: "text/plain" }).map((x) => `${x.name}=${x.value}`)).toEqual(["Content-Type=text/plain", "App-Name=Gleam Files", "App-Version=1.0.0", "Type=file"]);
    const t = buildTags({ type: "image/png", name: "hi.png", title: "  Hi ", license: "CC0-1.0", custom: [{ name: "Topic", value: "x" }], time: 1700000000 });
    expect(t.map((x) => `${x.name}=${x.value}`)).toEqual(["Content-Type=image/png", "App-Name=Gleam Files", "App-Version=1.0.0", "Type=file", "File-Name=hi.png", "Title=Hi", "Unix-Time=1700000000", "License=CC0-1.0", "Topic=x"]);
  });
  it("states the implied terms of every fixed license", () => {
    expect(LICENSES.filter((l) => l.value && l.value !== UDL).every((l) => IMPLIED[l.value])).toBe(true);
    expect(IMPLIED["CC-BY-SA-4.0"].derivation).toBe("Same license only");
    expect(IMPLIED["CC-BY-NC-4.0"].commercial).toBe("Not allowed");
  });
  it("adds UDL terms only with the UDL, and none for not allowed", () => {
    const udl = { commercial: "Allowed-With-Credit", derivation: "" };
    expect(buildTags({ type: "a/b", license: UDL, udl }).slice(-2)).toEqual([{ name: "License", value: UDL }, { name: "Commercial-Use", value: "Allowed-With-Credit" }]);
    expect(buildTags({ type: "a/b", license: "CC-BY-NC-4.0", udl }).at(-1)).toEqual({ name: "License", value: "CC-BY-NC-4.0" });
    expect(cleanCustomTags([{ name: "Derivation", value: "x" }]).errors[0]).toMatch(/set by the page/);
  });
  it("drops blank rows and rejects half-filled, reserved and oversized ones", () => {
    expect(cleanCustomTags([{ name: "", value: "" }, { name: " A ", value: " b " }])).toEqual({ tags: [{ name: "A", value: "b" }], errors: [] });
    expect(cleanCustomTags([{ name: "A", value: "" }]).errors[0]).toMatch(/needs a value/);
    expect(cleanCustomTags([{ name: "", value: "v" }]).errors[0]).toMatch(/needs a name/);
    expect(cleanCustomTags([{ name: "content-type", value: "x" }]).errors[0]).toMatch(/set by the page/);
    expect(cleanCustomTags([{ name: "n".repeat(1025), value: "v" }]).errors[0]).toMatch(/over 1024/);
    expect(cleanCustomTags(Array.from({ length: 21 }, (_, i) => ({ name: `n${i}`, value: "v" }))).errors.at(-1)).toMatch(/at most 20/);
  });
  it("tags a file with the folder it starts in, and keeps that name from custom tags", () => {
    expect(buildTags({ type: "a/b", folder: "abc123" }).at(-1)).toEqual({ name: "Folder", value: "abc123" });
    const row = { name: "a.txt", type: "text/plain", title: "A" };
    expect(planTags([row], { customRows: [], folder: "abc123" }).tagsFor(row)).toContainEqual({ name: "Folder", value: "abc123" });
    expect(tagRowError({ name: "folder", value: "x" })).toMatchObject({ field: "name" });
  });
  it("limits one file's tags to 2 KB in total and its title to 200 characters", () => {
    const base = buildTags({ type: "text/plain" });
    expect(tagProblem("f", base)).toBeNull();
    expect(tagProblem("f", [...base, { name: "Big", value: "x".repeat(2100) }])).toMatch(/over the 2048-byte limit/);
    expect(tagProblem("f", buildTags({ type: "text/plain", title: "t".repeat(201) }))).toMatch(/200 characters/);
  });
  it("plans tags for every row with the first problem", () => {
    const rows = [row({ name: "a", title: "ok" }), row({ name: "b", title: "t".repeat(201) })];
    const p = planTags(rows, { license: "", customRows: [] });
    expect(p.problem).toMatch(/^b:/);
    expect(p.tagsFor(rows[0]).map((t) => t.name)).toEqual(["Content-Type", "App-Name", "App-Version", "Type", "File-Name", "Title", "Unix-Time"]);
  });
});

describe("duplicates", () => {
  it("skips files already listed, repeated in one drop, empty and oversized", () => {
    const a = file("a.txt", 5);
    const out = partitionFiles(["a.txt|5|1"], [a, file("b.txt", 5), file("b.txt", 5), file("c.txt", 0), file("d.bin", 300_000_000)]);
    expect(out.add.map((f) => f.name)).toEqual(["b.txt"]);
    expect(out).toMatchObject({ duplicates: 2, empty: 1, tooBig: 1 });
  });
  it("treats a same-name file of another size or date as different", () => {
    const out = partitionFiles(["a.txt|5|1"], [file("a.txt", 6), file("a.txt", 5, { lastModified: 2 })]);
    expect(out.add).toHaveLength(2);
  });
});

describe("store", () => {
  beforeEach(() => {
    useUpload.setState({ rows: [], license: "", customRows: [], notice: "" });
  });
  afterEach(() => vi.restoreAllMocks());

  it("adds files once, loads prices only for paid ones and notes skipped files", async () => {
    const spy = vi.spyOn(net, "fetchPrice").mockResolvedValue(3000000000n);
    useUpload.getState().addFiles([file("small.txt", 100000), file("big.bin", 100001)]);
    expect(useUpload.getState().rows.map((r) => r.free)).toEqual([true, false]);
    useUpload.getState().addFiles([file("small.txt", 100000)]);
    expect(useUpload.getState().rows).toHaveLength(2);
    expect(useUpload.getState().notice).toBe("1 is already in the list.");
    await vi.waitFor(() => expect(useUpload.getState().rows[1].price).toEqual({ state: "ok", winston: "3000000000" }));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(100001);
  });
  it("marks a failed price as an error", async () => {
    vi.spyOn(net, "fetchPrice").mockRejectedValue(new Error("down"));
    useUpload.getState().addFiles([file("big.bin", 200000)]);
    await vi.waitFor(() => expect(useUpload.getState().rows[0].price).toEqual({ state: "error" }));
    expect(priceLabel(useUpload.getState().rows[0])).toBe("Price unavailable");
  });
  it("edits titles, licence and custom tags and removes rows", () => {
    vi.spyOn(net, "fetchPrice").mockResolvedValue(1n);
    const s = useUpload.getState();
    s.addFiles([file("a.txt", 5)]);
    s.setTitle("a.txt|5|1", "Hello");
    s.setLicense("CC0-1.0");
    s.addTag();
    const id = useUpload.getState().customRows[0].id;
    s.setTag(id, { name: "A", value: "b" });
    expect(useUpload.getState()).toMatchObject({ license: "CC0-1.0", rows: [{ title: "Hello" }], customRows: [{ name: "A", value: "b" }] });
    s.removeTag(id);
    s.remove("a.txt|5|1");
    expect(useUpload.getState().rows).toEqual([]);
    expect(useUpload.getState().customRows).toEqual([]);
  });
  it("turns an unconfirmed row into accepted once the gateway has it", async () => {
    useUpload.setState({ rows: [row({ key: "k", status: "unconfirmed", id: "ID" })] });
    vi.spyOn(net, "checkLink").mockResolvedValueOnce("missing").mockResolvedValueOnce("found");
    await useUpload.getState().checkRow("k");
    expect(useUpload.getState().rows[0]).toMatchObject({ status: "unconfirmed", message: expect.stringMatching(/Not found yet/) });
    await useUpload.getState().checkRow("k");
    expect(useUpload.getState().rows[0]).toMatchObject({ status: "accepted", message: "" });
  });
  it("keeps an unconfirmed row unconfirmed when the gateway can't be reached", async () => {
    useUpload.setState({ rows: [row({ key: "k", status: "unconfirmed", id: "ID" })] });
    vi.spyOn(net, "checkLink").mockResolvedValue("unknown");
    await useUpload.getState().checkRow("k");
    expect(useUpload.getState().rows[0].status).toBe("unconfirmed");
    expect(UNCONFIRMED).toMatch(/you may pay twice/);
  });
});

describe("data item ids", () => {
  it("derives the id arbundles derives and checks the data tail", async () => {
    const jwk = await Arweave.crypto.generateJWK();
    const data = new TextEncoder().encode("hello permaweb");
    const item = createData(data, new ArweaveSigner(jwk), { tags: [{ name: "Content-Type", value: "text/plain" }] });
    await item.sign(new ArweaveSigner(jwk));
    const raw = new Uint8Array(item.getRaw());
    expect(await itemId(raw)).toBe(item.id);
    expect(endsWith(raw, data)).toBe(true);
    expect(endsWith(raw, new TextEncoder().encode("hello permaweb!"))).toBe(false);
  }, 60_000);
  it("rejects a signature type it can't read", async () => {
    await expect(itemId(new Uint8Array([2, 0, 1, 2]))).rejects.toThrow(/unsupported/);
  });
});

describe("sendBatch", () => {
  const rawItem = (data, id = 1) => {
    const raw = new Uint8Array(2 + 512 + 10 + data.length);
    raw[0] = 1;
    raw[2] = id;
    raw.set(data, raw.length - data.length);
    return raw;
  };
  const harness = (rows) => {
    const state = Object.fromEntries(rows.map((r) => [r.key, { ...r }]));
    return { state, patch: (k, f) => Object.assign(state[k], f) };
  };
  const tags = [{ name: "Content-Type", value: "text/plain" }];
  const freeRow = (key) => ({ key, file: file(key, 4), free: true, tags });
  const data = new Uint8Array(4).fill(7);

  it("signs one free row with signDataItem, one batch call for several, then posts them", async () => {
    const rows = [freeRow("a"), freeRow("b")];
    const { state, patch } = harness(rows);
    const gleam = { signDataItem: vi.fn(), batchSignDataItem: vi.fn(async () => [rawItem(data, 1).buffer, rawItem(data, 2).buffer]) };
    const postItem = vi.fn(async () => {});
    await sendBatch({ rows, gleam, patch, deps: { postItem } });
    expect(gleam.batchSignDataItem).toHaveBeenCalledTimes(1);
    expect(gleam.signDataItem).not.toHaveBeenCalled();
    expect(gleam.batchSignDataItem.mock.calls[0][0][0]).toMatchObject({ tags });
    expect(postItem).toHaveBeenCalledTimes(2);
    expect(state.a.status).toBe("accepted");
    expect(state.a.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state.a.id).not.toBe(state.b.id);

    const one = harness([freeRow("c")]);
    const g1 = { signDataItem: vi.fn(async () => rawItem(data).buffer), batchSignDataItem: vi.fn() };
    await sendBatch({ rows: [freeRow("c")], gleam: g1, patch: one.patch, deps: { postItem } });
    expect(g1.signDataItem).toHaveBeenCalledTimes(1);
    expect(g1.batchSignDataItem).not.toHaveBeenCalled();
  });
  it("returns rows to ready with 'Signing cancelled' when Gleam is rejected, and posts nothing", async () => {
    const rows = [freeRow("a")];
    const { state, patch } = harness(rows);
    const postItem = vi.fn();
    await sendBatch({ rows, gleam: { signDataItem: async () => { throw new Error("User rejected the request"); } }, patch, deps: { postItem } });
    expect(state.a.status).toBe("ready");
    expect(state.a.message).toMatch(/^Signing cancelled\. Nothing was charged/);
    expect(postItem).not.toHaveBeenCalled();
  });
  it("marks a signed row unconfirmed, keeping its id, when the bundler never answers", async () => {
    const rows = [freeRow("a")];
    const { state, patch } = harness(rows);
    await sendBatch({ rows, gleam: { signDataItem: async () => rawItem(data).buffer }, patch, deps: { postItem: async () => { throw new Error("network"); } } });
    expect(state.a.status).toBe("unconfirmed");
    expect(state.a.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
  it("refuses a data item whose data Gleam changed", async () => {
    const rows = [freeRow("a")];
    const { state, patch } = harness(rows);
    const postItem = vi.fn();
    await sendBatch({ rows, gleam: { signDataItem: async () => rawItem(new Uint8Array(4).fill(9)).buffer }, patch, deps: { postItem } });
    expect(state.a.status).toBe("ready");
    expect(state.a.message).toMatch(/changed/);
    expect(postItem).not.toHaveBeenCalled();
  });

  const paidRow = (key) => ({ key, file: file(key, 4), free: false, tags });
  const fakeTx = (reward = "3000000000") => ({ id: "TX" + reward, reward, setSignature(s) { this.sig = s; } });
  const signer = { sign: vi.fn(async (tx) => ({ id: tx.id, owner: "o", reward: tx.reward, tags: [], signature: "s" })) };

  it("signs every file in one request and the paid files' bundle in a second, then uploads both", async () => {
    const rows = [freeRow("a"), paidRow("p"), paidRow("q")];
    const { state, patch } = harness(rows);
    const gleam = { ...signer, sign: vi.fn(signer.sign), batchSignDataItem: vi.fn(async () => [rawItem(data, 1), rawItem(data, 2), rawItem(data, 3)]) };
    const postItem = vi.fn(async () => {});
    const createTx = vi.fn(async () => fakeTx());
    const uploadTx = vi.fn(async (tx, onProgress) => onProgress(50));
    await sendBatch({ rows, gleam, patch, deps: { postItem, createTx, verifyTx: async () => true, uploadTx } });
    expect(gleam.batchSignDataItem).toHaveBeenCalledTimes(1);
    expect(gleam.sign).toHaveBeenCalledTimes(1);
    expect(createTx.mock.calls[0][1]).toEqual([{ name: "Bundle-Format", value: "binary" }, { name: "Bundle-Version", value: "2.0.0" }]);
    expect(postItem).toHaveBeenCalledTimes(1);
    expect(uploadTx).toHaveBeenCalledTimes(1);
    expect(state.a.status).toBe("accepted");
    expect(state.p).toMatchObject({ status: "accepted", progress: 100, bundle: "TX3000000000" });
    expect(state.p.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state.p.id).not.toBe(state.q.id);
  });
  it("returns only the paid rows to ready when the second request is rejected; free files still upload", async () => {
    const rows = [freeRow("a"), paidRow("p")];
    const { state, patch } = harness(rows);
    const gleam = { batchSignDataItem: async () => [rawItem(data, 1), rawItem(data, 2)], sign: vi.fn(async () => { throw new Error("Request cancelled"); }) };
    const uploadTx = vi.fn();
    await sendBatch({ rows, gleam, patch, deps: { postItem: async () => {}, createTx: async () => fakeTx(), verifyTx: async () => true, uploadTx } });
    expect(state.a.status).toBe("accepted");
    expect(state.p.status).toBe("ready");
    expect(state.p.message).toMatch(/Signing cancelled/);
    expect(uploadTx).not.toHaveBeenCalled();
  });
  it("marks the paid rows unconfirmed, never signing again, when the bundle upload fails", async () => {
    const rows = [paidRow("p")];
    const { state, patch } = harness(rows);
    const gleam = { signDataItem: async () => rawItem(data), sign: vi.fn(signer.sign) };
    await sendBatch({ rows, gleam, patch, deps: { createTx: async () => fakeTx(), verifyTx: async () => true, uploadTx: async () => { throw new Error("chunk failed"); } } });
    expect(state.p).toMatchObject({ status: "unconfirmed", bundle: "TX3000000000" });
    expect(gleam.sign).toHaveBeenCalledTimes(1);
  });
  it("blocks the paid request when the real fee exceeds the balance", async () => {
    const rows = [paidRow("p")];
    const { state, patch } = harness(rows);
    const gleam = { signDataItem: async () => rawItem(data), sign: vi.fn() };
    await sendBatch({ rows, gleam, patch, balance: 1000n, deps: { createTx: async () => fakeTx(), verifyTx: async () => true, uploadTx: vi.fn() } });
    expect(gleam.sign).not.toHaveBeenCalled();
    expect(state.p.status).toBe("ready");
    expect(state.p.message).toMatch(/Not enough AR/);
  });
});

describe("the signing wallet", () => {
  it("reads a real item's wallet, and sends or pays nothing signed by another one", async () => {
    const jwk = await Arweave.crypto.generateJWK();
    const s = new ArweaveSigner(jwk);
    const address = await Arweave.init({}).wallets.jwkToAddress(jwk);
    const sign = async ({ data }) => {
      const item = createData(data, s, { tags: [] });
      await item.sign(s);
      return new Uint8Array(item.getRaw());
    };
    const row = { key: "a", file: { arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }, free: true, tags: [] };
    expect(await itemOwner(await sign({ data: new Uint8Array([1]) }))).toBe(address);
    expect(await keyAddress(jwk.n)).toBe(address);
    const state = {};
    const patch = (_, fields) => Object.assign(state, fields);
    const postItem = vi.fn(async () => {});
    await sendBatch({ rows: [row], gleam: { signDataItem: sign }, patch, owner: "x".repeat(43), deps: { postItem } });
    expect(postItem).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "ready", message: expect.stringMatching(/different wallet.*Nothing was charged/) });
    await sendBatch({ rows: [row], gleam: { signDataItem: sign }, patch, owner: address, deps: { postItem } });
    expect(state.status).toBe("accepted");
  });
});

describe("bundles", () => {
  it("builds an ANS-104 bundle that arbundles reads and verifies", async () => {
    const jwk = await Arweave.crypto.generateJWK();
    const s = new ArweaveSigner(jwk);
    const items = [];
    for (const text of ["one", "two two"]) {
      const item = createData(new TextEncoder().encode(text), s, { tags: [{ name: "Content-Type", value: "text/plain" }] });
      await item.sign(s);
      items.push(item);
    }
    const raws = items.map((i) => new Uint8Array(i.getRaw()));
    const bundle = unbundleData(Buffer.from(bundleBytes(raws, items.map((i) => i.id))));
    expect(bundle.getIds()).toEqual(items.map((i) => i.id));
    expect(await bundle.verify()).toBe(true);
  }, 60_000);
});

describe("net", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (status, body = "") => ({ ok: status >= 200 && status < 300, status, text: async () => body });

  it("posts a data item with the bundler headers and treats 409 as accepted", async () => {
    const f = vi.fn(async () => reply(409));
    vi.stubGlobal("fetch", f);
    await net.postItem(new Uint8Array([1]));
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe("https://up.arweave.net/~bundler@1.0/tx");
    expect(f.mock.calls[0][1].headers).toMatchObject({ accept: "application/json", "content-type": "application/ans104", "bundler-subject": "body" });
  });
  it("retries a failing post with backoff and then throws", async () => {
    const f = vi.fn(async () => reply(500, "boom"));
    vi.stubGlobal("fetch", f);
    const wait = vi.fn(async () => {});
    await expect(net.postItem(new Uint8Array([1]), { wait })).rejects.toThrow(/500/);
    expect(f).toHaveBeenCalledTimes(4);
    expect(wait.mock.calls.map((c) => c[0])).toEqual([1000, 2000, 4000]);
  });
  it("reads a price as winston and rejects anything else", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, "3000000000")));
    expect(await net.fetchPrice(100001)).toBe(3000000000n);
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, "<html>")));
    await expect(net.fetchPrice(1)).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => reply(500, "1")));
    await expect(net.fetchBalance("addr")).rejects.toThrow(/500/);
  });
  it("checks a link: found, pending, missing or unknown", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => (url.includes("/status") ? reply(202) : reply(404))));
    expect(await net.checkLink("ID", { bundle: "B" })).toBe("pending");
    vi.stubGlobal("fetch", vi.fn(async (url, init) => (init?.method === "HEAD" ? reply(200) : reply(404))));
    expect(await net.checkLink("ID")).toBe("found");
    vi.stubGlobal("fetch", vi.fn(async () => reply(404)));
    expect(await net.checkLink("ID", { bundle: "B" })).toBe("missing");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await net.checkLink("ID")).toBe("unknown");
  });
});

describe("rejection detection", () => {
  it("recognises wallet refusals", () => {
    expect(isRejection(new Error("User rejected the request"))).toBe(true);
    expect(isRejection("cancelled")).toBe(true);
    expect(isRejection(new Error("socket hang up"))).toBe(false);
  });
});

describe("defaults", () => {
  it("titles a new row with a readable form of its file name", () => {
    expect(makeRow(file("photo.jpeg", 10)).title).toBe("Photo");
    expect(niceTitle("my_cool-file.v2.png")).toBe("My cool file v2");
    expect(niceTitle("README")).toBe("README");
    expect(niceTitle(".env")).toBe(".env");
  });

  it("restores a connection Gleam already granted, and nothing else", async () => {
    const saved = globalThis.gleam;
    useWallet.setState({ address: null, status: "idle", error: "" });
    globalThis.gleam = { getPermissions: async () => [], getActiveAddress: vi.fn(async () => "ADDR") };
    await useWallet.getState().restore();
    expect(useWallet.getState().status).toBe("idle");
    globalThis.gleam = { getPermissions: async () => ["ACCESS_ADDRESS"], getActiveAddress: async () => "ADDR" };
    await useWallet.getState().restore();
    expect(useWallet.getState()).toMatchObject({ status: "connected", address: "ADDR" });
    if (saved === undefined) delete globalThis.gleam; else globalThis.gleam = saved;
  });

  it("disconnects by revoking the grant in Gleam", async () => {
    const saved = globalThis.gleam;
    const disconnect = vi.fn(async () => {});
    globalThis.gleam = { disconnect };
    useWallet.setState({ address: "ADDR", status: "connected", error: "" });
    await useWallet.getState().disconnect();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(useWallet.getState()).toMatchObject({ status: "idle", address: null });
    if (saved === undefined) delete globalThis.gleam; else globalThis.gleam = saved;
  });

  it("reports Gleam missing at once when window.gleam is absent", async () => {
    const saved = globalThis.gleam;
    delete globalThis.gleam;
    useWallet.setState({ address: null, status: "idle", error: "" });
    expect(await useWallet.getState().connect()).toBeNull();
    expect(useWallet.getState()).toMatchObject({ status: "missing", address: null });
    if (saved !== undefined) globalThis.gleam = saved;
  });
});

describe("review and tag-row wording", () => {
  const f = { free: true };
  const p = { free: false };
  it("says how many Gleam requests to expect", () => {
    expect(approvalText([f, f])).toEqual({ heading: "Gleam will ask you to approve 1 request:", steps: ["Sign your files."] });
    expect(approvalText([p])).toEqual({ heading: "Gleam will ask you to approve 2 requests:", steps: ["Sign your files.", "Pay for the paid upload."] });
    expect(approvalText([f, f, p, p])).toEqual({ heading: "Gleam will ask you to approve 2 requests:", steps: ["Sign your files.", "Pay for the paid uploads."] });
  });
  it("ties each tag-row problem to its input", () => {
    expect(tagRowError({ name: "", value: "" })).toBeNull();
    expect(tagRowError({ name: "A", value: "" })).toEqual({ field: "value", message: "Add a value" });
    expect(tagRowError({ name: "", value: "v" })).toEqual({ field: "name", message: "Add a name" });
    expect(tagRowError({ name: "Title", value: "v" })).toEqual({ field: "name", message: "Set automatically" });
    expect(tagRowError({ name: "A", value: "v" })).toBeNull();
  });
});

describe("goesToFiles", () => {
  it("sends a connected wallet to its files unless files are waiting or the uploader was asked for", () => {
    expect(goesToFiles({ connected: true, rows: [], hash: "" })).toBe(true);
    expect(goesToFiles({ connected: false, rows: [], hash: "" })).toBe(false);
    expect(goesToFiles({ connected: true, rows: [{}], hash: "" })).toBe(false);
    expect(goesToFiles({ connected: true, rows: [], hash: "#upload" })).toBe(false);
  });
});
