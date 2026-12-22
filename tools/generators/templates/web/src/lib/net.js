// Gateway reads around a write: chain height, fee, balance, a transaction's
// status, and this page's own manifest id. All CORS-open on arweave.net.
import { NODE } from "./site.js";

async function getText(path, signal) {
  const res = await fetch(`${NODE}/${path}`, { signal: signal ?? AbortSignal.timeout(15_000) });
  if (!res.ok && res.status !== 202) throw Object.assign(new Error(`${path.split("/")[0]} ${res.status}`), { status: res.status });
  return { status: res.status, text: await res.text() };
}

export const info = async (signal) => JSON.parse((await getText("info", signal)).text);
export const height = async (signal) => (await info(signal)).height;
// Confirmations before the scheduler gives a message a slot: 10 on arweave.net;
// the devnode reports its own.
export const depth = async () => (await info())["pw-confirmation-depth"] ?? 10;
export const priceWinston = async () => BigInt((await getText("price/0")).text.trim());
export const balanceWinston = async (addr) => BigInt((await getText(`wallet/${addr}/balance`)).text.trim());
export const ar = (winston) => (Number(winston) / 1e12).toFixed(6);

// { state: "mempool" | "mined" | "unknown", height?, confirmations? }
export async function txStatus(id, signal) {
  try {
    const { status, text } = await getText(`tx/${id}/status`, signal);
    if (status === 202) return { state: "mempool" };
    const s = JSON.parse(text);
    return { state: "mined", height: s.block_height, confirmations: s.number_of_confirmations };
  } catch (e) {
    if (e.status === 404) return { state: "unknown" };
    throw e;
  }
}

// An id's own origin, <base32(id)>.arweave.net: the link that carries its
// preview tags and keeps its browser storage.
export function sandboxUrl(id) {
  const A = "abcdefghijklmnopqrstuvwxyz234567";
  const bin = atob(id.replace(/-/g, "+").replace(/_/g, "/"));
  let bits = 0, val = 0, out = "";
  for (let i = 0; i < bin.length; i++) {
    val = (val << 8) | bin.charCodeAt(i);
    bits += 8;
    while (bits >= 5) {
      out += A[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += A[(val << (5 - bits)) & 31];
  return `https://${out}.arweave.net/`;
}

// This page's manifest id (or stable link's reference id), from the sandbox host (<base32(id)>.arweave.net) or
// the /<id>/ path. Null off Arweave (development).
export function selfId() {
  const m = location.hostname.match(/^([a-z2-7]{52})\.arweave\.net$/);
  if (m) {
    const A = "abcdefghijklmnopqrstuvwxyz234567";
    let bits = 0, val = 0;
    const bytes = [];
    for (const ch of m[1]) {
      val = (val << 5) | A.indexOf(ch);
      bits += 5;
      if (bits >= 8) {
        bytes.push((val >>> (bits - 8)) & 255);
        bits -= 8;
      }
    }
    return btoa(String.fromCharCode(...bytes.slice(0, 32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  const seg = location.pathname.split("/")[1] ?? "";
  return /^[A-Za-z0-9_-]{43}$/.test(seg) ? seg : null;
}
