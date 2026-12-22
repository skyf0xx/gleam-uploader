// The Gleam connection, shared by the uploader and the header button.
// Only `window.gleam` is used; `window.arweaveWallet` is never read.
// Other features import `useWallet` from here: `address` is null until the
// user connects, and nothing connects on page load.
import { create } from "zustand";

const PERMISSIONS = ["ACCESS_ADDRESS", "SIGN_TRANSACTION"];

// Resolves with window.gleam once the extension or the Gleam app injects it, or null after `ms`.
export function whenGleam(ms = 2500) {
  return new Promise((resolve) => {
    if (globalThis.gleam) return resolve(globalThis.gleam);
    const done = () => {
      clearTimeout(timer);
      resolve(globalThis.gleam ?? null);
    };
    const timer = setTimeout(() => {
      removeEventListener("gleamWalletLoaded", done);
      resolve(globalThis.gleam ?? null);
    }, ms);
    addEventListener("gleamWalletLoaded", done, { once: true });
  });
}

// status: "idle" | "connecting" | "connected" | "missing" | "error".
export const useWallet = create((set, get) => ({
  address: null,
  status: "idle",
  error: "",
  connect: async () => {
    if (get().status === "connecting") return get().address;
    set({ status: "connecting", error: "" });
    const gleam = await whenGleam();
    if (!gleam) {
      set({ status: "missing", error: "Gleam isn't available in this browser." });
      return null;
    }
    try {
      await gleam.connect(PERMISSIONS, { name: "Gleam Upload" });
      const address = await gleam.getActiveAddress();
      set({ address, status: "connected", error: "" });
      return address;
    } catch (e) {
      set({ address: null, status: "error", error: `Couldn't connect: ${e?.message ?? e}` });
      return null;
    }
  },
  // Re-reads the active address, since the user can switch wallets inside Gleam.
  refresh: async () => {
    const gleam = globalThis.gleam;
    if (!gleam || get().status !== "connected") return get().address;
    try {
      const address = await gleam.getActiveAddress();
      if (address !== get().address) set({ address });
      return address;
    } catch {
      return get().address;
    }
  },
}));
