// The Gleam connection, shared by the uploader and the header button.
// Only `window.gleam` is used; `window.arweaveWallet` is never read.
// Other features import `useWallet` from here: `address` is null until the
// user connects, and nothing connects on page load.
import { create } from "zustand";

const PERMISSIONS = ["ACCESS_ADDRESS", "SIGN_TRANSACTION"];

// status: "idle" | "connecting" | "connected" | "missing" | "error".
export const useWallet = create((set, get) => ({
  address: null,
  status: "idle",
  error: "",
  connect: async () => {
    if (get().status === "connecting") return get().address;
    const gleam = globalThis.gleam;
    if (!gleam) {
      set({ status: "missing", error: "Gleam isn't installed in this browser." });
      return null;
    }
    set({ status: "connecting", error: "" });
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
