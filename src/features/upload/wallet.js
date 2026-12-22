// The Gleam connection, shared by the uploader and the header button.
// Only `window.gleam` is used; `window.arweaveWallet` is never read.
// Other features import `useWallet` from here: `address` is null until the
// user connects. On load, restore() only picks up a connection Gleam already granted; it never prompts.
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
  // Picks up a connection Gleam already granted this site, without a prompt. Gleam may inject after load.
  restore: async () => {
    const gleam = globalThis.gleam;
    if (!gleam || get().status !== "idle") return;
    try {
      const perms = await gleam.getPermissions?.();
      if (!Array.isArray(perms) || !perms.includes("ACCESS_ADDRESS")) return;
      const address = await gleam.getActiveAddress();
      if (address && get().status === "idle") set({ address, status: "connected", error: "" });
    } catch {
      // No granted connection: the user connects when they act.
    }
  },
  // Revokes this site's grant in Gleam; the state resets even if Gleam is gone.
  disconnect: async () => {
    if (get().status !== "connected") return;
    set({ address: null, status: "idle", error: "" });
    try {
      await globalThis.gleam?.disconnect?.();
    } catch {
      // Already revoked or Gleam unavailable: the page is disconnected either way.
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
