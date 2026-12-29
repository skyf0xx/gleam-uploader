// Reading a wallet's files and folder index from arweave.net, and saving a new copy of the index.
// `fetch` is read at call time so tests can replace it.
import { APP_VERSION, WRONG_WALLET, endsWith, isRejection, itemId, itemOwner } from "../upload/logic.js";
import { postItem } from "../upload/net.js";
import { ARWEAVE, GRAPHQL, buildQuery, parsePage } from "./arweave.js";
import { EMPTY, INDEX_APP, applyAll, newest, parseIndex } from "./logic.js";

// Free uploads end at 100 KB; this leaves room for the tags and the signature.
export const INDEX_MAX = 95_000;
// An index still listed without a block after this long was dropped by the network.
const DROPPED_AFTER = 6 * 3600;

const INDEX_QUERY = `query Index($owner: String!, $app: String!) {
  transactions(owners: [$owner], tags: [{ name: "App-Name", values: [$app] }], first: 20, sort: HEIGHT_DESC) {
    edges { node { id tags { name value } block { height } } }
  }
}`;

// A wallet arweave.net hasn't been asked about recently can take far longer to answer than one it has.
const GRAPHQL_TIMEOUT = 60_000;

async function graphql(body) {
  let res;
  try {
    res = await fetch(GRAPHQL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(GRAPHQL_TIMEOUT) });
  } catch {
    throw new Error("Couldn't reach arweave.net.");
  }
  if (!res.ok) throw new Error(`arweave.net answered ${res.status}.`);
  return res.json().catch(() => {
    throw new Error("arweave.net answered with something unexpected.");
  });
}

export async function listFiles(owner, cursor = null) {
  return parsePage(await graphql(buildQuery(owner, cursor)));
}

const pipe = async (bytes, through) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through)).arrayBuffer());

// The index as bytes, compressed only once it nears the free limit so small ones stay readable to anyone.
export async function encodeIndex(index) {
  const plain = new TextEncoder().encode(JSON.stringify(index));
  if (plain.length <= INDEX_MAX) return { bytes: plain, type: "application/json" };
  const bytes = await pipe(plain, new CompressionStream("gzip"));
  if (bytes.length > INDEX_MAX) throw new Error("Your folders hold more files than one free save can carry. Nothing was signed.");
  return { bytes, type: "application/gzip" };
}
export async function decodeIndex(bytes) {
  const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  return parseIndex(new TextDecoder().decode(gz ? await pipe(bytes, new DecompressionStream("gzip")) : bytes));
}

// The bytes of an item, or null when the gateway doesn't have it.
async function readItem(id) {
  for (const url of [`${ARWEAVE}/raw/${id}`, `${ARWEAVE}/${id}`]) {
    let res;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new Error("Couldn't reach arweave.net.");
    }
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
    if (res.status !== 404) throw new Error(`arweave.net answered ${res.status}.`);
  }
  return null;
}

// The wallet's newest saved index as { id, index }, or null when it has never saved one. Throws when one is listed
// but can't be read: carrying on without it would let the next save overwrite it.
export async function latestIndex(owner, now = Date.now()) {
  const raw = await graphql({ query: INDEX_QUERY, variables: { owner, app: INDEX_APP } });
  const edges = raw?.data?.transactions?.edges;
  if (!Array.isArray(edges)) throw new Error("arweave.net couldn't list your folders.");
  const found = edges.map(({ node }) => {
    const num = (name) => Number(node.tags.find((t) => t.name === name)?.value) || 0;
    return { id: node.id, seq: num("Seq"), time: num("Unix-Time"), pending: !node.block };
  }).sort((a, b) => b.seq - a.seq || b.time - a.time);
  for (const f of found) {
    const bytes = await readItem(f.id);
    if (!bytes) {
      if (f.pending && now / 1000 - f.time > DROPPED_AFTER) continue;
      throw new Error("Your latest folders are saved but arweave.net can't serve them yet. Try again in a minute.");
    }
    const index = await decodeIndex(bytes).catch((e) => {
      if (e instanceof TypeError) return null;
      throw e;
    });
    if (index) return { id: f.id, index };
  }
  if (found.length) throw new Error("Your saved folders couldn't be read.");
  return null;
}

// Whether the copy `at` was built on the save { id, seq }, following each copy to the one it replaced.
export async function builtOn(at, save) {
  let { id, index } = at;
  for (let steps = 0; steps < 50 && index && index.seq > save.seq; steps++) {
    id = index.prev;
    if (id === save.id) return true;
    const bytes = id && (await readItem(id));
    index = bytes ? await decodeIndex(bytes) : null;
  }
  return id === save.id;
}

// Applies the changes to the newest copy, has Gleam sign the result once and posts it. `known` is the newest copy this
// browser has seen, which arweave.net may not list yet.
export async function saveIndex({ owner, ops, known, gleam, now = Date.now(), post = postItem }) {
  const latest = newest(known, await latestIndex(owner, now));
  const savedAt = Math.floor(now / 1000);
  const index = { ...applyAll(latest?.index ?? EMPTY, ops), seq: (latest?.index.seq ?? 0) + 1, prev: latest?.id ?? null, savedAt };
  const { bytes, type } = await encodeIndex(index);
  const tags = [
    { name: "Content-Type", value: type },
    { name: "App-Name", value: INDEX_APP },
    { name: "App-Version", value: APP_VERSION },
    { name: "Type", value: "index" },
    { name: "Seq", value: String(index.seq) },
    { name: "Unix-Time", value: String(savedAt) },
  ];
  const out = await gleam.signDataItem({ data: bytes, tags }).catch((e) => {
    throw new Error(isRejection(e) ? "Cancelled in Gleam." : `Gleam couldn't sign: ${e?.message ?? e}.`);
  });
  const raw = out instanceof ArrayBuffer ? new Uint8Array(out) : out;
  if (!(raw instanceof Uint8Array) || !endsWith(raw, bytes)) throw new Error("Gleam returned an unexpected result.");
  if ((await itemOwner(raw)) !== owner) throw new Error(`${WRONG_WALLET}. Nothing was saved.`);
  const id = await itemId(raw);
  await post(raw).catch(() => {
    throw new Error("Arweave didn't confirm the save.");
  });
  return { id, index };
}
