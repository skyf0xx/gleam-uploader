// Signs and uploads a batch of rows. Free rows are signed as ANS-104 data items in one Gleam call and posted to the
// bundler; paid rows are L1 transactions signed one at a time and uploaded in chunks to arweave.net.
// A row that was signed and then fails to upload is marked "unconfirmed" and never signed again.
import { endsWith, isRejection, itemId } from "./logic.js";
import * as net from "./net.js";

const toBytes = (x) => (x instanceof Uint8Array ? x : x instanceof ArrayBuffer ? new Uint8Array(x) : null);

// rows: [{ key, file, free, tags }]. patch(key, fields) updates a row in the store.
// balance (winston, bigint) blocks paid signing when the transactions' fees exceed it; null skips the check.
// Returns nothing: every outcome is written to the rows.
export async function sendBatch({ rows, gleam, patch, dry = false, balance = null, deps = net }) {
  const free = rows.filter((r) => r.free);
  const paid = rows.filter((r) => !r.free);
  for (const r of rows) patch(r.key, { status: "waiting", message: "", progress: null });
  const back = (list, message) => list.forEach((r) => patch(r.key, { status: "ready", message, progress: null }));
  const why = (e) => (isRejection(e) ? "Signing cancelled. Nothing was charged." : `Signing failed: ${e?.message ?? e}. Nothing was charged.`);

  if (free.length) await sendFree({ free, gleam, patch, dry, deps, back, why });
  if (paid.length) await sendPaid({ paid, gleam, patch, dry, deps, back, why, balance });
}

async function sendFree({ free, gleam, patch, dry, deps, back, why }) {
  free.forEach((r) => patch(r.key, { status: "signing" }));
  let raws;
  let datas;
  try {
    datas = await Promise.all(free.map(async (r) => new Uint8Array(await r.file.arrayBuffer())));
    const reqs = free.map((r, i) => ({ data: datas[i], tags: r.tags }));
    const out = reqs.length === 1 ? [await gleam.signDataItem(reqs[0])] : await gleam.batchSignDataItem(reqs);
    raws = Array.isArray(out) ? out.map(toBytes) : [];
    if (raws.length !== free.length || raws.some((x) => !x)) throw new Error("Gleam returned an unexpected result");
  } catch (e) {
    return back(free, why(e));
  }
  const ids = [];
  for (let i = 0; i < free.length; i++) {
    try {
      if (!endsWith(raws[i], datas[i])) throw new Error("Gleam changed the file's data");
      ids[i] = await itemId(raws[i]);
    } catch (e) {
      return back(free, `Not uploaded: ${e.message}. Nothing was charged.`);
    }
  }
  for (let i = 0; i < free.length; i++) {
    const r = free[i];
    if (dry) {
      patch(r.key, { status: "signed", id: ids[i], message: "Dry run: signed, not sent." });
      continue;
    }
    patch(r.key, { status: "uploading", id: ids[i], progress: null });
    try {
      await deps.postItem(raws[i]);
      patch(r.key, { status: "accepted", id: ids[i], message: "" });
    } catch {
      patch(r.key, { status: "unconfirmed", id: ids[i], message: "" });
    }
  }
}

async function sendPaid({ paid, gleam, patch, dry, deps, back, why, balance }) {
  paid.forEach((r) => patch(r.key, { status: "signing" }));
  let txs;
  try {
    txs = [];
    for (const r of paid) txs.push(await deps.createTx(new Uint8Array(await r.file.arrayBuffer()), r.tags));
  } catch (e) {
    return back(paid, `Couldn't prepare the transaction: ${e?.message ?? e}. Nothing was charged.`);
  }
  const fee = txs.reduce((n, tx) => n + BigInt(tx.reward), 0n);
  if (balance !== null && fee > balance) return back(paid, "Not enough AR in this wallet for the current network fee. Nothing was charged.");
  for (let i = 0; i < paid.length; i++) {
    const r = paid[i];
    const tx = txs[i];
    try {
      const signed = await gleam.sign(tx);
      tx.setSignature({ id: signed.id, owner: signed.owner, reward: signed.reward, tags: signed.tags, signature: signed.signature });
      if (!(await deps.verifyTx(tx))) throw new Error("the signature doesn't verify");
    } catch (e) {
      if (isRejection(e)) return back(paid.slice(i), why(e));
      back([r], why(e));
      continue;
    }
    if (dry) {
      patch(r.key, { status: "signed", id: tx.id, message: "Dry run: signed, not sent." });
      continue;
    }
    patch(r.key, { status: "uploading", id: tx.id, progress: 0 });
    try {
      await deps.uploadTx(tx, (pct) => patch(r.key, { progress: Math.floor(pct) }));
      patch(r.key, { status: "accepted", id: tx.id, progress: 100, message: "" });
    } catch {
      patch(r.key, { status: "unconfirmed", id: tx.id, progress: null, message: "" });
    }
  }
}
