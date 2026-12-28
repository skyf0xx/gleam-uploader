// The header belongs to the layout. The page's island connects its Gleam button, and shows the
// links marked [data-connected-only] while a wallet is connected.
import { useEffect } from "react";
import { shortAddress } from "./logic.js";
import { useWallet } from "./wallet.js";

// onRestored runs once, after the first look for a connection Gleam already granted.
// canDisconnect() returning false keeps the wallet connected, e.g. while files are being signed.
export function useHeader({ onRestored, canDisconnect = () => true } = {}) {
  useEffect(() => {
    const btn = document.querySelector("[data-connect]");
    if (!btn) return;
    const onClick = () => {
      const w = useWallet.getState();
      if (w.status !== "connected") w.connect();
      else if (canDisconnect()) w.disconnect();
    };
    const paint = (s) => {
      const on = s.status === "connected";
      btn.textContent = on ? shortAddress(s.address) : s.status === "connecting" ? "Connecting…" : "Connect Gleam";
      btn.title = on ? "Disconnect" : "";
      if (on) btn.setAttribute("aria-label", `Disconnect ${s.address}`);
      else btn.removeAttribute("aria-label");
      document.querySelectorAll("[data-connected-only]").forEach((el) => { el.hidden = !on; });
    };
    const restore = () => useWallet.getState().restore();
    const onFocus = () => { if (canDisconnect()) useWallet.getState().refresh(); };
    btn.addEventListener("click", onClick);
    addEventListener("gleamWalletLoaded", restore);
    addEventListener("focus", onFocus);
    restore().finally(() => onRestored?.());
    paint(useWallet.getState());
    const off = useWallet.subscribe(paint);
    return () => {
      btn.removeEventListener("click", onClick);
      removeEventListener("gleamWalletLoaded", restore);
      removeEventListener("focus", onFocus);
      off();
    };
  }, []);
}
