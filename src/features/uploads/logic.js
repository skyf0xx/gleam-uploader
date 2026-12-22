// Reading a wallet's uploads from arweave.net GraphQL: the query, the checked parse and the row fields.
import * as v from "valibot";

export const GRAPHQL = "https://arweave.net/graphql";
export const ARWEAVE = "https://arweave.net";
export const APP_NAME = "Gleam Upload";
export const PAGE_SIZE = 20;

const QUERY = `query Uploads($owner: String!, $app: String!, $first: Int!, $after: String) {
  transactions(owners: [$owner], tags: [{ name: "App-Name", values: [$app] }], first: $first, after: $after, sort: HEIGHT_DESC) {
    pageInfo { hasNextPage }
    edges {
      cursor
      node { id data { size } tags { name value } block { timestamp height } bundledIn { id } }
    }
  }
}`;

// The POST body for one page; `cursor` is the last edge of the page before, or null for the first.
export function buildQuery(owner, cursor = null) {
  if (!owner || typeof owner !== "string") throw new Error("An address is needed to list uploads.");
  return { query: QUERY, variables: { owner, app: APP_NAME, first: PAGE_SIZE, after: cursor } };
}

const Count = v.pipe(v.union([v.string(), v.number()]), v.transform(Number), v.number(), v.integer(), v.minValue(0));

const Node = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  data: v.nullish(v.object({ size: Count })),
  tags: v.array(v.object({ name: v.string(), value: v.string() })),
  block: v.nullish(v.object({ timestamp: v.number(), height: v.number() })),
  bundledIn: v.nullish(v.object({ id: v.string() })),
});

const Response = v.object({
  data: v.object({
    transactions: v.object({
      pageInfo: v.object({ hasNextPage: v.boolean() }),
      edges: v.array(v.object({ cursor: v.string(), node: Node })),
    }),
  }),
});

const tag = (tags, name) => tags.find((t) => t.name === name)?.value.trim() || "";

function unixTime(raw) {
  return /^\d{1,12}$/.test(raw) ? Number(raw) : null;
}

export const titleOf = ({ title, fileName, id }) => title || fileName || id;

// One GraphQL node as a list row. `time` is block time in seconds when confirmed, else the Unix-Time tag.
export function toItem(node) {
  const title = tag(node.tags, "Title");
  const fileName = tag(node.tags, "File-Name");
  const confirmed = !!node.block;
  return {
    id: node.id,
    title,
    fileName,
    label: titleOf({ title, fileName, id: node.id }),
    type: tag(node.tags, "Content-Type").toLowerCase(),
    size: node.data?.size ?? null,
    time: confirmed ? node.block.timestamp : unixTime(tag(node.tags, "Unix-Time")),
    pending: !confirmed,
    bundle: node.bundledIn?.id ?? null,
  };
}

// Throws a readable error for GraphQL errors and for any response that doesn't fit the shape.
export function parsePage(raw) {
  if (Array.isArray(raw?.errors) && raw.errors.length) {
    throw new Error(`arweave.net couldn't list uploads: ${raw.errors[0]?.message ?? "query failed"}`);
  }
  const r = v.safeParse(Response, raw);
  if (!r.success) throw new Error("arweave.net answered with something unexpected, so the list can't be shown.");
  const { edges, pageInfo } = r.output.data.transactions;
  return {
    items: edges.map((e) => toItem(e.node)),
    hasNext: pageInfo.hasNextPage,
    cursor: edges.length ? edges[edges.length - 1].cursor : null,
  };
}

export function formatDate(seconds) {
  return seconds == null ? "" : new Date(seconds * 1000).toISOString().slice(0, 10);
}

// "3 hours ago", "yesterday": the largest whole unit that fits. `now` is in ms.
const AGO = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const AGO_UNITS = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
export function timeAgo(seconds, now = Date.now()) {
  if (seconds == null) return "";
  const diff = Math.round(now / 1000 - seconds);
  if (diff < 60) return "just now";
  const [unit, size] = AGO_UNITS.find(([, n]) => diff >= n);
  return AGO.format(-Math.floor(diff / size), unit);
}

// How long a pending item has left: arweave.net confirms in about 20 minutes. `seconds` is its Unix-Time tag, `now` is in ms.
export const CONFIRM_SECONDS = 20 * 60;
export function pendingNote(seconds, now = Date.now()) {
  if (seconds == null) return "Confirming";
  const elapsed = now / 1000 - seconds;
  const left = Math.ceil((CONFIRM_SECONDS - elapsed) / 60);
  if (left > 1) return `About ${left} min left`;
  if (elapsed < 3 * CONFIRM_SECONDS) return "Any minute now";
  return "Taking longer than usual";
}

// The full local date and time, for the hover title of a relative age.
export function formatFull(seconds) {
  return seconds == null ? "" : new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

// The section a row sits under: pending first, then by the viewer's calendar day. `now` is in ms.
function dayStart(ms, back = 0) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d.getTime();
}
export function groupLabel(item, now = Date.now()) {
  if (item.pending) return "Pending";
  if (item.time == null) return "Undated";
  const t = item.time * 1000;
  if (t >= dayStart(now)) return "Today";
  if (t >= dayStart(now, 1)) return "Yesterday";
  if (t >= dayStart(now, 6)) return "This week";
  return new Date(t).toLocaleDateString("en", { month: "long", year: "numeric" });
}

// Rows in labelled sections, in list order, with the pending section on top.
export function groupItems(items, now = Date.now()) {
  const groups = new Map();
  for (const item of [...items.filter((i) => i.pending), ...items.filter((i) => !i.pending)]) {
    const label = groupLabel(item, now);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(item);
  }
  return [...groups].map(([label, rows]) => ({ label, items: rows }));
}

// The time shown on a row, worded for its section: the age while pending, the clock today, the day this week, else the date.
export function rowTime(item, label, now = Date.now()) {
  if (item.time == null) return "";
  if (label === "Pending") return timeAgo(item.time, now);
  const d = new Date(item.time * 1000);
  const clock = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (label === "Today" || label === "Yesterday") return clock;
  if (label === "This week") return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${clock}`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// Totals for the line above the list.
export function summarize(items) {
  return {
    count: items.length,
    bytes: items.reduce((n, i) => n + (i.size ?? 0), 0),
    pending: items.filter((i) => i.pending).length,
  };
}

// The file's kind, which colours its tile, and the short label on it: the extension, else the subtype.
export const THUMB_MAX = 1_000_000;
export function fileKind(type = "", fileName = "") {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(fileName)?.[1] ?? "";
  const sub = type.split("/")[1]?.split(/[+;.-]/)[0] ?? "";
  const label = (ext || sub || "file").slice(0, 4).toUpperCase();
  const kind =
    type.startsWith("image/") ? "image" :
    type.startsWith("video/") ? "video" :
    type.startsWith("audio/") ? "audio" :
    /zip|tar|gzip|compressed|rar|7z/.test(type) ? "archive" :
    type.startsWith("text/") || /pdf|json|document|msword|sheet|presentation/.test(type) ? "doc" : "other";
  return { kind, label };
}

// A preview is shown for images small enough to fetch for a list.
export function hasThumb(item) {
  return item.type?.startsWith("image/") && item.size != null && item.size <= THUMB_MAX;
}

// Rows whose title or file name contains every word of the query, case ignored.
export const SEARCH_FROM = 16;
export function filterItems(items, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((i) => {
    const text = `${i.label} ${i.fileName}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

// Repeat uploads of one file (same name and size) folded under the newest, which carries the older ones as `copies`.
export function collapseCopies(items) {
  const firsts = new Map();
  const out = [];
  for (const item of items) {
    const key = item.size != null ? `${item.fileName || item.label}|${item.size}` : null;
    const first = key && firsts.get(key);
    if (first) first.copies.push(item);
    else {
      const row = { ...item, copies: [] };
      if (key) firsts.set(key, row);
      out.push(row);
    }
  }
  return out;
}

// The ids an upload just made, passed from the uploader as #new=<id>,<id>.
export function newIds(hash = "") {
  const m = /(?:^#|&)new=([^&]*)/.exec(hash);
  return m ? m[1].split(",").filter((id) => /^[A-Za-z0-9_-]{43}$/.test(id)) : [];
}

// <offset>.arweave.net forms, shortest first: ceil(offset / 10^n) with a unit suffix, valid only inside the item's bytes.
const UNITS = [["y", 24], ["z", 21], ["e", 18], ["p", 15], ["t", 12], ["g", 9], ["m", 6], ["k", 3]];
export function shortForms(offset, size) {
  const start = BigInt(offset), end = start + BigInt(size);
  const forms = [];
  for (const [unit, exp] of UNITS) {
    const scale = 10n ** BigInt(exp);
    const n = (start + scale - 1n) / scale;
    if (n > 0n && n * scale < end) forms.push(`${n}${unit}`);
  }
  forms.push(String(start));
  return forms.sort((a, b) => a.length - b.length);
}

// The item's weave offset and size from arweave.net, or null until its bundle is in a block.
export async function placement(id, fetchImpl = fetch) {
  const res = await fetchImpl(`${ARWEAVE}/~arweave@2.9/raw=${id}`, { method: "HEAD" }).catch(() => null);
  const offset = res?.ok ? res.headers.get("offset") : null;
  if (!offset || !/^\d+$/.test(offset)) return null;
  const size = BigInt(res.headers.get("header-length") ?? 0) + BigInt(res.headers.get("data-length") ?? 0);
  return size > 0n ? { offset, size: String(size) } : null;
}

// The short host for an item, e.g. "393364563600k.arweave.net", or null while it has no placement.
export async function shortHost(id, fetchImpl = fetch) {
  const at = await placement(id, fetchImpl);
  return at ? `${shortForms(at.offset, at.size)[0]}.arweave.net` : null;
}
