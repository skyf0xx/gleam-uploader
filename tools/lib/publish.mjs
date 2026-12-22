// Publishes files and folders to Arweave, signed in the Gleam wallet.
//   - A file of 100 KB or less as stored (after compression) is an ANS-104
//     data item uploaded free to up.arweave.net. Served about 10 s later.
//   - A larger file is an L1 data transaction (at least about 0.003 AR).
//   - A folder adds a path manifest; its routes resolve 15 s to 2 min later.
//   - JS, CSS and WASM are brotli-compressed and tagged Content-Encoding: br
//     (arweave.net sends the tag as a header whatever the client accepts, so
//     HTML, text and JSON stay plain for every client).
// plan() signs nothing: sizes, what is free, what costs AR.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import Arweave from "arweave";
import { at, readJson, writeJson } from "./paths.mjs";

export const UPLOAD = "https://up.arweave.net/~bundler@1.0/tx";
export const FREE_LIMIT = 100 * 1000;
const COMPRESS = new Set([".js", ".mjs", ".css", ".wasm"]);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".opus": "audio/ogg",
  ".webm": "video/webm", ".mp4": "video/mp4", ".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8",
};
export const typeOf = (file) => TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";

export const arweave = Arweave.init({ host: "arweave.net", port: 443, protocol: "https", timeout: 60_000 });

export function encode(file, raw) {
  if (!COMPRESS.has(path.extname(file).toLowerCase())) return { bytes: raw, tags: [] };
  const br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
  if (br.byteLength >= raw.byteLength * 0.95) return { bytes: raw, tags: [] };
  return { bytes: br, tags: [{ name: "Content-Encoding", value: "br" }] };
}

const walk = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.name.startsWith(".")) return [];
    const full = path.join(dir, d.name);
    return d.isDirectory() ? walk(full, base) : [path.relative(base, full).split(path.sep).join("/")];
  });

// Every file of a folder, encoded, with its upload route.
export function plan(dir) {
  const files = walk(dir).map((file) => {
    const raw = fs.readFileSync(path.join(dir, file));
    const { bytes, tags } = encode(file, raw);
    return { file, raw: raw.byteLength, stored: bytes.byteLength, bytes, tags: [{ name: "Content-Type", value: typeOf(file) }, ...tags], free: bytes.byteLength <= FREE_LIMIT };
  });
  return {
    files,
    total: files.reduce((n, f) => n + f.stored, 0),
    js: files.filter((f) => /\.m?js$/.test(f.file)).reduce((n, f) => n + f.stored, 0),
    paid: files.filter((f) => !f.free),
    nested: files.filter((f) => f.file.includes("/") && f.file.endsWith(".html")).map((f) => f.file),
  };
}

export async function postItem(item) {
  let last;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(UPLOAD, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/ans104", "bundler-subject": "body" },
        body: item.getRaw(),
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();
      if (res.ok || res.status === 409) return;
      last = new Error(`up.arweave.net ${res.status}: ${text.slice(0, 200)}`);
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
  }
  throw last;
}

async function postTx(tx) {
  const uploader = await arweave.transactions.getUploader(tx);
  while (!uploader.isComplete) await uploader.uploadChunk();
}

// Approval rounds uploadAll needs for these files: one for the free ones, one for the paid.
export const rounds = (files) => (files.some((f) => f.free) ? 1 : 0) + (files.some((f) => !f.free) ? 1 : 0);

// Signs (one wallet click per batch) and uploads. list: [{ bytes, tags }].
// Returns ids in order. dry: sign only.
export async function uploadAll(gleam, list, { dry = false, log = console.error } = {}) {
  const free = list.map((x, i) => [x, i]).filter(([x]) => x.bytes.byteLength <= FREE_LIMIT);
  const paid = list.map((x, i) => [x, i]).filter(([x]) => x.bytes.byteLength > FREE_LIMIT);
  const ids = new Array(list.length);
  if (free.length) {
    const items = await gleam.signItems(free.map(([x]) => ({ data: x.bytes, tags: x.tags })));
    items.forEach((item, k) => (ids[free[k][1]] = item.id));
    if (!dry) for (const item of items) await postItem(item);
  }
  if (paid.length) {
    const txs = [];
    for (const [x] of paid) {
      const tx = await arweave.createTransaction({ data: x.bytes }, "use_wallet");
      for (const t of x.tags) tx.addTag(t.name, t.value);
      txs.push(tx);
    }
    log(`${paid.length} file(s) over 100 KB go on L1: ${txs.map((t) => arweave.ar.winstonToAr(t.reward)).join(", ")} AR`);
    const signed = await gleam.signTxs(txs);
    signed.forEach((tx, k) => (ids[paid[k][1]] = tx.id));
    if (!dry) for (const tx of signed) await postTx(tx);
  }
  return ids;
}

// A folder: files in one batch, then the manifest. Each top-level x.html is
// also published under the key x, so /x, /x.html and /x/ all serve it
// (arweave.net resolves manifest paths as nested keys, with no SPA fallback).
export async function publishDir(gleam, dir, { index = "index.html", fallback, dry = false, log = console.error } = {}) {
  const p = plan(dir);
  if (!p.files.some((f) => f.file === index)) throw new Error(`${index} is not in ${dir}`);
  if (p.nested.length) throw new Error(`nested pages are served as empty responses on arweave.net: ${p.nested.join(", ")}`);
  log(`Signing ${p.files.length} file(s), ${p.total} bytes stored. Approve in the Gleam page.`);
  gleam.step = `the site's ${p.files.length} files`;
  const ids = await uploadAll(gleam, p.files, { dry, log });
  const paths = {};
  p.files.forEach((f, i) => (paths[f.file] = { id: ids[i] }));
  for (const file of Object.keys(paths)) {
    const clean = file.replace(/\.html$/, "");
    if (clean !== file && !file.includes("/") && file !== index && !paths[clean]) paths[clean] = paths[file];
  }
  const manifest = { manifest: "arweave/paths", version: "0.2.0", index: { path: index }, ...(fallback && paths[fallback] ? { fallback: { id: paths[fallback].id } } : {}), paths };
  log("Signing the manifest.");
  gleam.step = "the site's manifest (its table of contents)";
  const [id] = await uploadAll(gleam, [{ bytes: Buffer.from(JSON.stringify(manifest)), tags: [{ name: "Content-Type", value: "application/x.arweave-manifest+json" }, { name: "Type", value: "manifest" }] }], { dry, log });
  return { id, files: p.files.length, stored: p.total };
}

export async function publishFile(gleam, file, { dry = false } = {}) {
  const raw = fs.readFileSync(file);
  const { bytes, tags } = encode(file, raw);
  const [id] = await uploadAll(gleam, [{ bytes, tags: [{ name: "Content-Type", value: typeOf(file) }, ...tags] }], { dry });
  return id;
}

// <base32(id)>.arweave.net: each id's own origin.
export function sandbox(id) {
  const A = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0, v = 0, out = "";
  for (const x of Buffer.from(id, "base64url")) {
    v = (v << 8) | x;
    bits += 8;
    while (bits >= 5) {
      out += A[(v >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += A[(v << (5 - bits)) & 31];
  return `https://${out}.arweave.net`;
}

export function record(entry) {
  const file = at(".pw/publishes.json");
  writeJson(file, [...readJson(file, []), { ...entry, at: new Date().toISOString() }]);
}
