// The wallet a write signs with. Gleam (window.gleam) first: it never forwards
// to another wallet. Then window.arweaveWallet, a wallet the user already has.
// With neither, the user is sent to install Gleam. On the devnode, a dev
// identity (alice, bob, carol, owner) chosen in the dev panel signs nothing and
// costs nothing.
import { DEV_NODE, NODE } from "./site.js";

const PERMISSIONS = ["ACCESS_ADDRESS", "SIGN_TRANSACTION"];
export const DEV_KEY = "pw:dev-identity";

export async function devIdentity() {
  if (!DEV_NODE) return null;
  const name = localStorage.getItem(DEV_KEY) ?? "alice";
  if (name === "wallet") return null;
  const ids = await fetch(`${NODE}/~dev/identities`).then((r) => r.json());
  return ids[name] ? { dev: true, name, address: ids[name] } : null;
}

// Where to get Gleam: the download page on a computer; on a phone, this page
// opened in the Gleam app (or its store page when the app isn't installed).
export function gleamInstallUrl() {
  const phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  return phone ? `https://open.gleamwallet.app/browse?url=${encodeURIComponent(location.href)}` : "https://gleamwallet.app/download";
}

// Connects only when the user acts. Returns { wallet, address } or throws a
// message fit for the status line.
export async function connect() {
  const dev = await devIdentity();
  if (dev) return { wallet: dev, address: dev.address };
  const wallet = globalThis.gleam ?? globalThis.arweaveWallet;
  if (!wallet) throw new Error(`No wallet found. Get Gleam, then reload: ${gleamInstallUrl()}`);
  await wallet.connect(PERMISSIONS, { name: document.title || "app" });
  return { wallet, address: await wallet.getActiveAddress() };
}
