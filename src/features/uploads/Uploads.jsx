// My uploads: the connected wallet's files, read from arweave.net.
import { useEffect, useState } from "react";
import { useMounted } from "../../lib/mounted.js";
import { formatSize, shortAddress } from "../upload/logic.js";
import { useWallet } from "../upload/wallet.js";
import { formatDate, shortHost, timeAgo } from "./logic.js";
import { useUploads } from "./store.js";

// The header button belongs to the layout; this island connects it and shows the short address.
function useHeader(onRestored) {
  useEffect(() => {
    const btn = document.querySelector("[data-connect]");
    if (!btn) return;
    const onClick = () => {
      const w = useWallet.getState();
      if (w.status === "connected") w.disconnect();
      else w.connect();
    };
    const paint = (s) => {
      btn.textContent = s.status === "connected" ? shortAddress(s.address) : s.status === "connecting" ? "Connecting…" : "Connect Gleam";
      btn.title = s.status === "connected" ? "Disconnect" : "";
      if (s.status === "connected") btn.setAttribute("aria-label", `Disconnect ${s.address}`);
      else btn.removeAttribute("aria-label");
      const link = document.querySelector("[data-uploads-link]");
      if (link) link.hidden = s.status !== "connected";
    };
    btn.addEventListener("click", onClick);
    const restore = () => useWallet.getState().restore();
    restore().finally(onRestored);
    const onFocus = () => useWallet.getState().refresh();
    addEventListener("gleamWalletLoaded", restore);
    addEventListener("focus", onFocus);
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

const hosts = new Map();

// The short offset link once the item is in a block; the id link until then.
function useShortHost(id, pending) {
  const [host, setHost] = useState(() => hosts.get(id) ?? null);
  useEffect(() => {
    if (pending || host) return;
    let live = true;
    if (!hosts.has(id)) hosts.set(id, shortHost(id).catch(() => null));
    Promise.resolve(hosts.get(id)).then((h) => {
      if (!h) hosts.delete(id);
      else hosts.set(id, h);
      if (live && h) setHost(h);
    });
    return () => { live = false; };
  }, [id, pending, host]);
  return typeof host === "string" ? host : null;
}

function Row({ item }) {
  const date = formatDate(item.time);
  const name = item.fileName && item.fileName !== item.label ? item.fileName : "";
  const host = useShortHost(item.id, item.pending);
  const href = host ? `https://${host}/` : `https://arweave.net/${item.id}`;
  return (
    <li className="band">
      <span className="info">
        <span className="title">{item.label}</span>
        {name && <span className="file">{name}</span>}
      </span>
      <span className="size">{item.size != null ? formatSize(item.size) : ""}</span>
      {date ? <time className="when" dateTime={date} title={date}>{timeAgo(item.time)}</time> : <span className="when" />}
      <span className="state">{item.pending && <span className="pill">Pending</span>}</span>
      <span className="row-links">
        <a href={href} target="_blank" rel="noopener noreferrer">{host ?? `arweave.net/${item.id.slice(0, 8)}…`}<span className="sr-only"> {item.label} (opens in a new tab)</span></a>
      </span>
    </li>
  );
}

export default function Uploads() {
  const mounted = useMounted();
  const [restored, setRestored] = useState(false);
  const wallet = useWallet();
  const { items, status, error, hasNext, more, retry } = useUploads();
  useHeader(() => setRestored(true));

  const { address } = wallet;
  const connected = wallet.status === "connected" && !!address;
  useEffect(() => {
    if (connected) {
      if (useUploads.getState().address !== address) useUploads.getState().load(address);
    } else {
      useUploads.getState().reset();
    }
  }, [connected, address]);

  if (!mounted || !restored) return <div className="uploads" />;

  if (!connected) {
    const failed = wallet.status === "missing" || wallet.status === "error";
    return (
      <div className="uploads">
        {failed ? <p className="status bad">{wallet.error}</p> : <p>Connect Gleam to see your uploads.</p>}
        {wallet.status !== "missing" && (
          <button type="button" className="primary" onClick={() => useWallet.getState().connect()} disabled={wallet.status === "connecting"}>
            {wallet.status === "connecting" ? "Connecting…" : "Connect Gleam"}
          </button>
        )}
      </div>
    );
  }

  const failed = status === "error";
  const empty = status === "loaded" && items.length === 0;
  return (
    <div className="uploads">
      {(status === "loading" || status === "idle") && <p className="status" role="status">Loading…</p>}
      {failed && (
        <p className="status bad" role="alert">
          {error} <button type="button" className="link" onClick={retry}>Retry</button>
        </p>
      )}
      {empty && <p>No uploads yet. <a href="./">Upload a file</a></p>}
      {items.length > 0 && (
        <ul className="bands">
          {items.map((item) => <Row key={item.id} item={item} />)}
        </ul>
      )}
      {items.length > 0 && hasNext && (
        <div className="more">
          <button type="button" onClick={more} disabled={status === "more"}>{status === "more" ? "Loading…" : "Load more"}</button>
        </div>
      )}
    </div>
  );
}
