// Pure rules for the uploader: free/paid split, sizes, prices, tags, duplicates.
import { check, maxLength, minLength, object, pipe, safeParse, string, trim } from "valibot";

export const FREE_LIMIT = 100 * 1000;
export const MAX_FILE = 256 * 1000 * 1000;
export const APP_NAME = "Gleam Files";
export const APP_VERSION = "1.0.0";
// The Universal Data License: its tag terms are Commercial-Use and Derivation; no tag means not allowed.
export const UDL = "yRj4a5KMctX_uOmKWCFJIjmY8DeJcusVk6-HzLiM_t8";
export const TAG_BYTES = 2048;
export const MAX_CUSTOM_TAGS = 20;
export const RESERVED = ["content-type", "app-name", "app-version", "type", "file-name", "title", "folder", "unix-time", "license", "commercial-use", "derivation"];

export const LICENSES = [
  { value: "", label: "None" },
  { value: "CC0-1.0", label: "CC0 (public domain)" },
  { value: "CC-BY-4.0", label: "CC BY 4.0" },
  { value: "CC-BY-SA-4.0", label: "CC BY-SA 4.0" },
  { value: "CC-BY-NC-4.0", label: "CC BY-NC 4.0" },
  { value: UDL, label: "Universal Data License (UDL)" },
  { value: "All Rights Reserved", label: "All rights reserved" },
];

export const UDL_COMMERCIAL = [
  { value: "", label: "Not allowed" },
  { value: "Allowed", label: "Allowed" },
  { value: "Allowed-With-Credit", label: "With credit" },
];

// What each fixed license already says, shown read-only. UDL terms are chosen instead.
export const IMPLIED = {
  "CC0-1.0": { commercial: "Allowed", derivation: "Allowed" },
  "CC-BY-4.0": { commercial: "With credit", derivation: "With credit" },
  "CC-BY-SA-4.0": { commercial: "With credit", derivation: "Same license only" },
  "CC-BY-NC-4.0": { commercial: "Not allowed", derivation: "With credit, non-commercial" },
  "All Rights Reserved": { commercial: "Not allowed", derivation: "Not allowed" },
};

export const UDL_DERIVATION = [
  { value: "", label: "Not allowed" },
  { value: "Allowed-With-Credit", label: "With credit" },
  { value: "Allowed-With-Indication", label: "If marked as changed" },
  { value: "Allowed-With-License-Passthrough", label: "Same license only" },
];

const TYPES = {
  html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", avif: "image/avif",
  gif: "image/gif", ico: "image/x-icon", wasm: "application/wasm", mp3: "audio/mpeg", ogg: "audio/ogg", opus: "audio/ogg",
  webm: "video/webm", mp4: "video/mp4", woff: "font/woff", woff2: "font/woff2", txt: "text/plain", md: "text/markdown",
  pdf: "application/pdf", csv: "text/csv", zip: "application/zip",
};

export function contentType(file) {
  if (file.type) return file.type;
  const ext = /\.([A-Za-z0-9]+)$/.exec(file.name)?.[1]?.toLowerCase();
  return (ext && TYPES[ext]) || "application/octet-stream";
}

export const isFree = (bytes) => bytes <= FREE_LIMIT;
export const fileKey = (f) => `${f.name}|${f.size}|${f.lastModified}`;
export const utf8 = (s) => new TextEncoder().encode(String(s ?? "")).length;

// Splits dropped files into those to add, duplicates (of the list or of each other), empty ones and oversized ones.
export function partitionFiles(existingKeys, files) {
  const seen = new Set(existingKeys);
  const out = { add: [], duplicates: 0, empty: 0, tooBig: 0 };
  for (const f of files) {
    const key = fileKey(f);
    if (seen.has(key)) out.duplicates++;
    else if (f.size === 0) out.empty++;
    else if (f.size > MAX_FILE) out.tooBig++;
    else {
      seen.add(key);
      out.add.push(f);
    }
  }
  return out;
}

export function formatSize(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  const digits = (n) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  if (bytes < 1e6) return `${digits(bytes / 1e3)} KB`;
  if (bytes < 1e9) return `${digits(bytes / 1e6)} MB`;
  return `${digits(bytes / 1e9)} GB`;
}

// Row height in px: 56 at 1 KB or less, 132 at 100 MB or more, log scale between.
export function rowHeight(bytes) {
  const t = (Math.log10(Math.max(bytes, 1000)) - 3) / 5;
  return Math.round(56 + 76 * Math.min(1, Math.max(0, t)));
}

// Winston (a decimal string or bigint) as AR, rounded up to 6 decimals, trailing zeros trimmed.
export function formatAr(winston) {
  const w = BigInt(winston);
  if (w === 0n) return "0 AR";
  const winstonPerMicro = 10n ** 6n;
  const microPerAr = 10n ** 6n;
  const micro = (w + winstonPerMicro - 1n) / winstonPerMicro;
  const whole = micro / microPerAr;
  const frac = String(micro % microPerAr).padStart(6, "0").replace(/0+$/, "");
  return `${whole}${frac ? `.${frac}` : ""} AR`;
}

export const parseWinston = (text) => (/^\d+$/.test(String(text).trim()) ? BigInt(String(text).trim()) : null);

// Label of a row's price pill: Free, the AR amount, "…" while loading, "Price unavailable" on failure.
export function priceLabel(row) {
  if (row.free) return "Free";
  if (row.price?.state === "ok") return formatAr(row.price.winston);
  if (row.price?.state === "error") return "Price unavailable";
  return "…";
}

// Sum of the paid rows' prices: { winston, state: "ok" | "loading" | "error" | "none" }.
export function paidTotal(rows) {
  const paid = rows.filter((r) => !r.free);
  if (!paid.length) return { winston: 0n, state: "none" };
  if (paid.some((r) => r.price?.state === "error")) return { winston: null, state: "error" };
  if (paid.some((r) => r.price?.state !== "ok")) return { winston: null, state: "loading" };
  return { winston: paid.reduce((n, r) => n + BigInt(r.price.winston), 0n), state: "ok" };
}

export function totalsText(rows) {
  const free = rows.filter((r) => r.free).length;
  const parts = [`${rows.length} ${rows.length === 1 ? "file" : "files"}`, `${free} free`];
  const t = paidTotal(rows);
  if (t.state === "ok") parts.push(formatAr(t.winston));
  else if (t.state === "loading") parts.push("price loading…");
  else if (t.state === "error") parts.push("price unavailable");
  return parts.join(" · ");
}


// "my_cool-file.v2.png" -> "My cool file v2": the default title for a file.
export function niceTitle(name) {
  const words = name.replace(/\.[^./]+$/, "").replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

export function shortAddress(a) {
  return a && a.length > 10 ? `${a.slice(0, 5)}…${a.slice(-3)}` : a || "";
}

export function gleamInstallUrl(userAgent, href) {
  const phone = /Android|iPhone|iPad|iPod/i.test(userAgent);
  return phone ? `https://open.gleamwallet.app/browse?url=${encodeURIComponent(href)}` : "https://gleamwallet.app/download";
}

const bytesCap = (n, what) => check((s) => utf8(s) <= n, `${what} is over ${n} bytes`);
const CustomTag = object({
  name: pipe(string(), trim(), minLength(1, "A tag needs a name"), bytesCap(1024, "A tag name")),
  value: pipe(string(), trim(), minLength(1, "A tag needs a value"), bytesCap(3072, "A tag value")),
});
export const TitleField = pipe(string(), trim(), maxLength(200, "A title can be up to 200 characters"));

// Custom tag rows from the drawer to tags. Fully blank rows are dropped; the rest must validate and not reuse a reserved name.
// The one problem a custom tag row has, tied to the input that shows it, or null.
export function tagRowError({ name, value }) {
  const n = name.trim();
  const v = value.trim();
  if (!n && !v) return null;
  if (!n) return { field: "name", message: "Add a name" };
  if (RESERVED.includes(n.toLowerCase())) return { field: "name", message: "Set automatically" };
  if (new TextEncoder().encode(n).length > 1024) return { field: "name", message: "Too long" };
  if (!v) return { field: "value", message: "Add a value" };
  if (new TextEncoder().encode(v).length > 3072) return { field: "value", message: "Too long" };
  return null;
}

// What Gleam will ask: one request signs every file; paid files then need one more, for the transaction that carries them.
export function approvalText(rows) {
  const paid = rows.filter((r) => !r.free).length;
  if (!paid) return { heading: "Gleam will ask you to approve 1 request:", steps: ["Sign your files."] };
  const up = paid === 1 ? "upload" : "uploads";
  return { heading: "Gleam will ask you to approve 2 requests:", steps: ["Sign your files.", `Pay for the paid ${up}.`] };
}

export function cleanCustomTags(rows) {
  const tags = [];
  const errors = [];
  rows.filter((r) => r.name.trim() || r.value.trim()).forEach((r, i) => {
    const res = safeParse(CustomTag, { name: r.name, value: r.value });
    if (!res.success) return errors.push(`Tag ${i + 1}: ${res.issues[0].message}`);
    if (RESERVED.includes(res.output.name.toLowerCase())) return errors.push(`Tag ${i + 1}: "${res.output.name}" is set by the page`);
    tags.push(res.output);
  });
  if (tags.length > MAX_CUSTOM_TAGS) errors.push(`Use at most ${MAX_CUSTOM_TAGS} custom tags`);
  return { tags, errors };
}

// Tags for one file. `folder` is the id of the folder it starts in; the folder index records any later move.
export function buildTags({ type, name = "", title = "", folder = "", license = "", udl = {}, custom = [], time }) {
  const tags = [
    { name: "Content-Type", value: type },
    { name: "App-Name", value: APP_NAME },
    { name: "App-Version", value: APP_VERSION },
    { name: "Type", value: "file" },
  ];
  if (name) tags.push({ name: "File-Name", value: name });
  if (title.trim()) tags.push({ name: "Title", value: title.trim() });
  if (folder) tags.push({ name: "Folder", value: folder });
  if (time != null) tags.push({ name: "Unix-Time", value: String(time) });
  if (license) tags.push({ name: "License", value: license });
  if (license === UDL && udl.commercial) tags.push({ name: "Commercial-Use", value: udl.commercial });
  if (license === UDL && udl.derivation) tags.push({ name: "Derivation", value: udl.derivation });
  return [...tags, ...custom];
}

export const tagBytes = (tags) => tags.reduce((n, t) => n + utf8(t.name) + utf8(t.value), 0);

// Returns an error message for one file's tags, or null.
export function tagProblem(name, tags) {
  const title = tags.find((t) => t.name === "Title");
  if (title && !safeParse(TitleField, title.value).success) return `${name}: a title can be up to 200 characters`;
  if (tagBytes(tags) > TAG_BYTES) return `${name}: tags use ${tagBytes(tags)} bytes, over the ${TAG_BYTES}-byte limit`;
  return null;
}

// Tags of every row plus the first problem found, if any.
export function planTags(rows, { license, udl = {}, customRows, folder = "", time = Math.floor(Date.now() / 1000) }) {
  const { tags: custom, errors } = cleanCustomTags(customRows);
  const tagsFor = (r) => buildTags({ type: r.type, name: r.name, title: r.title, folder, license, udl, custom, time });
  const problem = errors[0] ?? rows.map((r) => tagProblem(r.name, tagsFor(r))).find(Boolean) ?? null;
  return { custom, problem, tagsFor };
}

export const b64url = (u8) => {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

// Data item id: base64url of SHA-256 over the signature. Reads the Arweave (RSA, type 1) layout: 2-byte type, 512-byte signature.
export const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

const putLE = (buf, off, value) => {
  for (let i = 0, v = value; i < 32 && v > 0; i++, v = Math.floor(v / 256)) buf[off + i] = v % 256;
};

// An ANS-104 binary bundle: the item count, then each item's size and id as 32-byte little-endian fields, then the items.
export function bundleBytes(raws, ids) {
  const head = new Uint8Array(32 + 64 * raws.length);
  putLE(head, 0, raws.length);
  raws.forEach((raw, i) => {
    putLE(head, 32 + 64 * i, raw.length);
    head.set(fromB64url(ids[i]), 64 + 64 * i);
  });
  const out = new Uint8Array(head.length + raws.reduce((n, r) => n + r.length, 0));
  out.set(head);
  let off = head.length;
  for (const raw of raws) {
    out.set(raw, off);
    off += raw.length;
  }
  return out;
}

export async function itemId(raw) {
  const type = raw[0] | (raw[1] << 8);
  if (type !== 1) throw new Error("Gleam returned a data item with an unsupported signature type");
  const sig = raw.slice(2, 514);
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", sig)));
}

// The address of a base64url public key, and of the wallet that signed a data item (its key is the 512 bytes after the signature).
const addressOf = async (key) => b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", key)));
export const keyAddress = (owner) => addressOf(fromB64url(owner));
export const itemOwner = (raw) => addressOf(raw.slice(514, 1026));
export const WRONG_WALLET = "Gleam signed with a different wallet";

export const endsWith = (raw, data) => {
  if (raw.length < data.length) return false;
  const off = raw.length - data.length;
  for (let i = 0; i < data.length; i++) if (raw[off + i] !== data[i]) return false;
  return true;
};

export const isRejection = (e) => /reject|cancel|denied|declin|refus|closed|abort/i.test(String(e?.message ?? e));

// The landing page sends a connected wallet to its files, unless files are waiting here or the visitor asked for the uploader.
export const goesToFiles = ({ connected, rows, hash }) => connected && rows.length === 0 && hash !== "#upload";

// Whether the row has an id the user can look up.
export const hasId = (r) => ["accepted", "unconfirmed", "signed"].includes(r.status);

export const UNCONFIRMED = "The upload service didn't confirm this file. Check its link before uploading again, or you may pay twice.";
