// The app's stable link: one reference@1.0 item per app, moved to each new
// front end. arweave.net serves a reference at three addresses that never
// change while the site behind them does:
//   https://<weave offset, in short form>.arweave.net/   (short; known once the item is in a block)
//   https://<base32(referenceId)>.arweave.net/           (at once; its own origin, so storage carries over)
//   https://arweave.net/<referenceId>                     (a redirect to the line above)
// Create: device, authority, timestamp, reference-value. Move: device,
// reference-id, timestamp (above every earlier one), reference-value. Both are
// free data items whose data is one space, signed by the authority.
import { postItem, sandbox } from "./publish.mjs";
import { ARWEAVE } from "./target.mjs";

const DEVICE = "reference@1.0";
const SPACE = Buffer.from(" ");
const tag = (name, value) => ({ name, value: String(value) });

export const createItem = ({ authority, timestamp, value }) => ({
  data: SPACE,
  tags: [tag("device", DEVICE), tag("authority", authority), tag("timestamp", timestamp), tag("reference-value", value)],
});

export const moveItem = ({ referenceId, timestamp, value }) => ({
  data: SPACE,
  tags: [tag("device", DEVICE), tag("reference-id", referenceId), tag("timestamp", timestamp), tag("reference-value", value)],
});

async function graphql(query, variables) {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(`${ARWEAVE}/graphql`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return (await res.json()).data;
      last = new Error(`graphql ${res.status}`);
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw last;
}

const tagsOf = (node) => Object.fromEntries((node?.tags ?? []).map((t) => [t.name, t.value]));

// The newest move the authority signed for this reference, as indexed: { timestamp, value } or null.
export async function newestMove(referenceId, authority) {
  const data = await graphql(
    `query($id: [String!]!, $owners: [String!]) { transactions(owners: $owners, tags: [{ name: "reference-id", values: $id }], first: 100) { edges { node { id tags { name value } } } } }`,
    { id: [referenceId], owners: authority ? [authority] : null },
  );
  let best = null;
  for (const { node } of data?.transactions?.edges ?? []) {
    const t = tagsOf(node);
    if (t.device !== DEVICE || !/^\d+$/.test(t.timestamp ?? "")) continue;
    const ts = Number(t.timestamp);
    if (!best || ts > best.timestamp) best = { timestamp: ts, value: t["reference-value"] };
  }
  return best;
}

// A reference's create item: { authority, timestamp, value } or null.
export async function readCreate(referenceId) {
  const data = await graphql(`query($ids: [ID!]) { transactions(ids: $ids) { edges { node { id owner { address } tags { name value } } } } }`, { ids: [referenceId] });
  const node = data?.transactions?.edges?.[0]?.node;
  const t = tagsOf(node);
  if (!node || t.device !== DEVICE || t["reference-id"]) return null;
  return { authority: t.authority ?? node.owner.address, timestamp: Number(t.timestamp ?? 0), value: t["reference-value"] };
}

// Where a reference points now, as indexed (a move signed moments ago may not show yet).
export async function current(referenceId) {
  const init = await readCreate(referenceId);
  if (!init) return null;
  const move = await newestMove(referenceId, init.authority);
  return { authority: init.authority, value: move && move.timestamp > init.timestamp ? move.value : init.value, timestamp: Math.max(init.timestamp, move?.timestamp ?? 0) };
}

// Above the stored timestamp and every indexed one, so a move from another machine or a skewed clock still wins.
export async function nextTimestamp(ref, now = Date.now()) {
  const indexed = await newestMove(ref.id, ref.authority).catch(() => null);
  return Math.max(now, (ref.timestamp ?? 0) + 1, (indexed?.timestamp ?? 0) + 1);
}

export const post = (items) => Promise.all(items.map(postItem));

export function record(id, { authority, target, timestamp }) {
  return { id, authority, target, timestamp, url: `${ARWEAVE}/${id}`, sandbox: `${sandbox(id)}/` };
}

// <offset>.arweave.net forms, shortest first: ceil(offset / 10^n) with a unit
// suffix, valid only when the value lands inside the item's bytes.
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

// The item's weave offset and size, once its bundle is in a block; null before.
export async function placement(id) {
  const res = await fetch(`${ARWEAVE}/~arweave@2.9/raw=${id}`, { method: "HEAD", signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const offset = res?.ok ? res.headers.get("offset") : null;
  if (!offset || !/^\d+$/.test(offset)) return null;
  const size = BigInt(res.headers.get("header-length") ?? 0) + BigInt(res.headers.get("data-length") ?? 0);
  return size > 0n ? { offset, size: String(size) } : null;
}

// arweave.net is a pool: a member can miss a page another serves, so try three times.
async function page(url) {
  for (let i = 0; i < 3; i++) {
    const text = await fetch(url, { signal: AbortSignal.timeout(20_000) })
      .then(async (r) => (r.ok ? r.text() : null))
      .catch(() => null);
    if (text !== null) return text;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return null;
}

// The shortest form that serves what the reference's own origin serves, or null.
export async function findShort(ref) {
  const at = await placement(ref.id);
  if (!at) return null;
  const want = await page(ref.sandbox);
  if (!want) return null;
  for (const form of shortForms(at.offset, at.size)) if ((await page(`https://${form}.arweave.net/`)) === want) return form;
  return null;
}
