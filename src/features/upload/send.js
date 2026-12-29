// Signs and uploads a batch. Every file is signed as an ANS-104 data item in one Gleam request. Free items are posted
// to the bundler; paid items are packed into one ANS-104 bundle carried by a single L1 transaction, signed in a second
// request and uploaded in chunks to arweave.net. A row that was signed and then fails to upload is marked "unconfirmed"
// and never signed again. There is no size limit: the browser's memory is the limit, so each copy of a file's bytes is
// dropped as soon as nothing else needs it.
import { WRONG_WALLET, bundleBytes, endsWith, isRejection, itemId, itemOwner, keyAddress } from "./logic.js";
import * as net from "./net.js";

const BUNDLE_TAGS = [
  { name: "Bundle-Format", value: "binary" },
  { name: "Bundle-Version", value: "2.0.0" },
];

const toBytes = (x) => (x instanceof Uint8Array ? x : x instanceof ArrayBuffer ? new Uint8Array(x) : null);

// The message for a browser that can't hold or read the bytes, or null for any other error.
const memoryProblem = (e) =>
  e?.name === "NotReadableError"
    ? "The browser couldn't read this file. It may be too large, or moved or changed since you added it. Nothing was charged."
    : e?.name === "RangeError"
      ? "This browser ran out of memory. Try fewer or smaller files. Nothing was charged."
      : null;

// rows: [{ key, file, free, tags }]. patch(key, fields) updates a row in the store.
// balance (winston, bigint) blocks the paid request when the bundle's fee exceeds it; null skips the check.
// owner is the address the page shows: a signature from any other wallet is thrown away before anything is sent or paid.
// Returns nothing: every outcome is written to the rows.
export async function sendBatch({ rows, gleam, patch, owner = null, balance = null, deps = net }) {
  const back = (list, message) => list.forEach((r) => patch(r.key, { status: "ready", message, progress: null }));
  const why = (e) =>
    memoryProblem(e) ?? (isRejection(e) ? "Signing cancelled. Nothing was charged." : `Signing failed: ${e?.message ?? e}. Nothing was charged.`);
  rows.forEach((r) => patch(r.key, { status: "signing", message: "", progress: null }));

  const datas = [];
  for (const r of rows) {
    try {
      datas.push(new Uint8Array(await r.file.arrayBuffer()));
    } catch (e) {
      back(rows.filter((other) => other !== r), `Not uploaded: ${r.file.name} couldn't be read. Nothing was charged.`);
      return back([r], why(e));
    }
  }
  let raws;
  try {
    const reqs = rows.map((r, i) => ({ data: datas[i], tags: r.tags }));
    const out = reqs.length === 1 ? [await gleam.signDataItem(reqs[0])] : await gleam.batchSignDataItem(reqs);
    raws = Array.isArray(out) ? out.map(toBytes) : [];
    if (raws.length !== rows.length || raws.some((x) => !x)) throw new Error("Gleam returned an unexpected result");
  } catch (e) {
    return back(rows, why(e));
  }
  const items = [];
  try {
    for (let i = 0; i < rows.length; i++) {
      if (!endsWith(raws[i], datas[i])) throw new Error("Gleam changed the file's data");
      datas[i] = null; // the signed item holds the same bytes
      if (owner && (await itemOwner(raws[i])) !== owner) throw new Error(WRONG_WALLET);
      items.push({ row: rows[i], raw: raws[i], id: await itemId(raws[i]) });
      raws[i] = null;
    }
  } catch (e) {
    return back(rows, memoryProblem(e) ?? `Not uploaded: ${e.message}. Nothing was charged.`);
  }

  const free = items.filter((x) => x.row.free);
  const paid = items.filter((x) => !x.row.free);
  free.forEach((x) => patch(x.row.key, { status: "waiting" }));
  const tx = paid.length ? await signBundle({ paid, gleam, deps, back, why, owner, balance }) : null;

  for (const x of free) {
    patch(x.row.key, { status: "uploading", id: x.id, progress: null });
    try {
      await deps.postItem(x.raw);
      patch(x.row.key, { status: "accepted", id: x.id, message: "" });
    } catch {
      patch(x.row.key, { status: "unconfirmed", id: x.id, message: "" });
    }
    x.raw = null;
  }
  if (tx) await uploadBundle({ paid, tx, patch, deps });
}

async function signBundle({ paid, gleam, deps, back, why, owner, balance }) {
  const rows = paid.map((x) => x.row);
  let tx;
  try {
    tx = await deps.createTx(bundleBytes(paid.map((x) => x.raw), paid.map((x) => x.id)), BUNDLE_TAGS);
    paid.forEach((x) => (x.raw = null)); // the bundle holds the same bytes
  } catch (e) {
    back(rows, memoryProblem(e) ?? `Couldn't prepare the transaction: ${e?.message ?? e}. Nothing was charged.`);
    return null;
  }
  if (balance !== null && BigInt(tx.reward) > balance) {
    back(rows, "Not enough AR in this wallet for the current network fee. Nothing was charged.");
    return null;
  }
  try {
    const signed = await gleam.sign(tx);
    tx.setSignature({ id: signed.id, owner: signed.owner, reward: signed.reward, tags: signed.tags, signature: signed.signature });
    if (!(await deps.verifyTx(tx))) throw new Error("the signature doesn't verify");
    if (owner && (await keyAddress(signed.owner)) !== owner) throw new Error(WRONG_WALLET);
  } catch (e) {
    back(rows, why(e));
    return null;
  }
  return tx;
}

async function uploadBundle({ paid, tx, patch, deps }) {
  paid.forEach((x) => patch(x.row.key, { status: "uploading", id: x.id, bundle: tx.id, progress: 0 }));
  try {
    await deps.uploadTx(tx, (pct) => paid.forEach((x) => patch(x.row.key, { progress: Math.floor(pct) })));
    paid.forEach((x) => patch(x.row.key, { status: "accepted", progress: 100, message: "" }));
  } catch {
    paid.forEach((x) => patch(x.row.key, { status: "unconfirmed", progress: null, message: "" }));
  }
}
