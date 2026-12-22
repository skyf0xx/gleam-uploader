// Network calls of the uploader: prices, balance, the free bundler, L1 uploads and link checks.
// `fetch` is read at call time so tests can replace it.
import { parseWinston } from "./logic.js";

export const GATEWAY = "https://arweave.net";
export const BUNDLER = "https://up.arweave.net/~bundler@1.0/tx";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function winston(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  const text = await res.text();
  const w = res.ok ? parseWinston(text) : null;
  if (w === null) throw new Error(`arweave.net answered ${res.status}`);
  return w;
}

export const fetchPrice = (bytes) => winston(`${GATEWAY}/price/${bytes}`);
export const fetchBalance = (address) => winston(`${GATEWAY}/wallet/${address}/balance`);

// Posts a signed data item. 200 and 409 (already stored) both mean accepted; other answers and network errors retry with backoff.
export async function postItem(raw, { attempts = 4, wait = sleep } = {}) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(BUNDLER, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/ans104", "bundler-subject": "body" },
        body: raw,
        signal: AbortSignal.timeout(30_000),
      });
      const text = await res.text();
      if (res.ok || res.status === 409) return;
      last = new Error(`up.arweave.net answered ${res.status}: ${text.slice(0, 120)}`);
    } catch (e) {
      last = e;
    }
    if (attempt < attempts) await wait(500 * 2 ** attempt);
  }
  throw last;
}

let arweavePromise;
// Loads arweave-js on the first paid file.
export const arweave = () =>
  (arweavePromise ??= import("arweave").then((m) => (m.default ?? m).init({ host: "arweave.net", port: 443, protocol: "https", timeout: 60_000 })));

// Unsigned L1 transaction: `owner` stays empty and Gleam fills it in when it signs.
export async function createTx(bytes, tags) {
  const a = await arweave();
  const tx = await a.createTransaction({ data: bytes });
  for (const t of tags) tx.addTag(t.name, t.value);
  return tx;
}

export async function verifyTx(tx) {
  return (await arweave()).transactions.verify(tx);
}

export async function uploadTx(tx, onProgress) {
  const a = await arweave();
  const uploader = await a.transactions.getUploader(tx);
  while (!uploader.isComplete) {
    await uploader.uploadChunk();
    onProgress?.(uploader.pctComplete);
  }
}

// Looks for an upload on the gateway: "found", "pending" (its bundle transaction is in the mempool), "missing" or
// "unknown" (network error). A paid item is checked through the bundle transaction that carries it.
export async function checkLink(id, { bundle } = {}) {
  try {
    if (bundle) {
      const res = await fetch(`${GATEWAY}/tx/${bundle}/status`, { signal: AbortSignal.timeout(15_000) });
      if (res.status === 202) return "pending";
      if (res.ok) return "found";
    }
    const head = await fetch(`${GATEWAY}/${id}`, { method: "HEAD", signal: AbortSignal.timeout(15_000) });
    return head.ok ? "found" : "missing";
  } catch {
    return "unknown";
  }
}
