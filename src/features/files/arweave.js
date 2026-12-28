// Reading a wallet's files from arweave.net GraphQL: the query, the checked parse and each file's fields.
import * as v from "valibot";
import { APP_NAME } from "../upload/logic.js";

export const GRAPHQL = "https://arweave.net/graphql";
export const ARWEAVE = "https://arweave.net";
export const PAGE_SIZE = 100;

const QUERY = `query Files($owner: String!, $app: String!, $first: Int!, $after: String) {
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
  if (!owner || typeof owner !== "string") throw new Error("An address is needed to list files.");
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
    folder: tag(node.tags, "Folder"),
    time: confirmed ? node.block.timestamp : unixTime(tag(node.tags, "Unix-Time")),
    pending: !confirmed,
    bundle: node.bundledIn?.id ?? null,
  };
}

// Throws a readable error for GraphQL errors and for any response that doesn't fit the shape.
export function parsePage(raw) {
  if (Array.isArray(raw?.errors) && raw.errors.length) {
    throw new Error(`arweave.net couldn't list files: ${raw.errors[0]?.message ?? "query failed"}`);
  }
  const r = v.safeParse(Response, raw);
  if (!r.success) throw new Error("arweave.net answered with something unexpected, so your files can't be shown.");
  const { edges, pageInfo } = r.output.data.transactions;
  return {
    items: edges.map((e) => toItem(e.node)),
    hasNext: pageInfo.hasNextPage,
    cursor: edges.length ? edges[edges.length - 1].cursor : null,
  };
}

// The full local date and time, for the hover title of a relative age.
export function formatFull(seconds) {
  return seconds == null ? "" : new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

// The file's kind, which colours its tile, and the short label on it: the extension, else the subtype.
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

