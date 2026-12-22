// My uploads: the connected wallet's files, read from arweave.net.
import { useEffect, useState } from "react";
import { useMounted } from "../../lib/mounted.js";
import { formatSize, shortAddress } from "../upload/logic.js";
import { useWallet } from "../upload/wallet.js";
import { PAGE_SIZE, SEARCH_FROM, collapseCopies, fileKind, filterItems, formatDate, formatFull, groupItems, hasThumb, pendingNote, rowTime, shortHost, summarize } from "./logic.js";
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

// While any row is pending: re-read the list and re-word the ages every minute, while the tab is visible.
const POLL_MS = 60_000;
function usePoll(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      if (document.hidden) return;
      setNow(Date.now());
      useUploads.getState().refresh();
    };
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active]);
  return now;
}

// A preview for small images, else a tile coloured by kind with the extension on it.
function Tile({ item }) {
  const [broken, setBroken] = useState(false);
  const { kind, label } = fileKind(item.type, item.fileName);
  if (hasThumb(item) && !broken) {
    return <img className="tile thumb" src={`https://arweave.net/${item.id}`} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />;
  }
  return <span className="tile" data-kind={kind} aria-hidden="true">{label}</span>;
}

// The whole row opens the upload: the title link stretches over it.
function Row({ item, label, now }) {
  const date = formatDate(item.time);
  const name = item.fileName && item.fileName !== item.label ? item.fileName : "";
  const host = useShortHost(item.id, item.pending);
  const href = host ? `https://${host}/` : `https://arweave.net/${item.id}`;
  const [open, setOpen] = useState(false);
  const copies = item.copies ?? [];
  return (
    <li className="entry">
      <Tile item={item} />
      <span className="info">
        <span className="title-line">
          <a className="title" href={href} target="_blank" rel="noopener noreferrer">{item.label}<span className="sr-only"> (opens in a new tab)</span></a>
          {copies.length > 0 && (
            <button type="button" className="copies-btn" aria-expanded={open} aria-controls={`copies-${item.id}`} onClick={() => setOpen(!open)}>
              ×{copies.length + 1}<span className="sr-only"> uploads of this file: {open ? "hide" : "show"} the older ones</span>
            </button>
          )}
        </span>
        {name && <span className="file">{name}</span>}
      </span>
      <span className="meta">
      <span className="size">{item.size != null ? formatSize(item.size) : ""}</span>
      {date ? <time className="when" dateTime={date} title={formatFull(item.time)}>{rowTime(item, label, now)}</time> : <span className="when" />}
      {item.pending ? (
        <span className="state">
          <span className="pill" title="Waiting for arweave.net to confirm it, about 20 minutes">Pending</span>
          <span className="eta">{pendingNote(item.time, now)}</span>
        </span>
      ) : (
        <span className="where">{host ?? `arweave.net/${item.id.slice(0, 8)}…`}</span>
      )}
      </span>
      {open && (
        <ul className="copies" id={`copies-${item.id}`}>
          {copies.map((c) => <Copy key={c.id} item={c} />)}
        </ul>
      )}
    </li>
  );
}

// An older upload of the same file: when, and its own link.
function Copy({ item }) {
  const host = useShortHost(item.id, item.pending);
  const href = host ? `https://${host}/` : `https://arweave.net/${item.id}`;
  return (
    <li>
      <span className="when">{formatFull(item.time) || "Undated"}</span>
      {item.pending && <span className="pill">Pending</span>}
      <a href={href} target="_blank" rel="noopener noreferrer">{host ?? `arweave.net/${item.id.slice(0, 8)}…`}<span className="sr-only"> (opens in a new tab)</span></a>
    </li>
  );
}

// Filters the loaded rows by name; with more pages unread, says the search covers only what's loaded.
function Search({ query, setQuery, shown, total, hasNext }) {
  const active = query.trim() !== "";
  return (
    <div className="search">
      <label className="sr-only" htmlFor="uploads-search">Search uploads by name</label>
      <input id="uploads-search" type="search" placeholder="Search by name" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      <p className="search-note" role="status">{active ? `${shown} of ${total}${hasNext ? " loaded" : ""} match` : hasNext ? `Searches the ${total} loaded so far` : ""}</p>
    </div>
  );
}

// The totals line, then one card with a labelled section per day.
function List({ items, shown, query, hasNext, now }) {
  const sum = summarize(items);
  const parts = [`${sum.count}${hasNext ? "+" : ""} ${sum.count === 1 && !hasNext ? "file" : "files"}`];
  if (!hasNext) parts.push(formatSize(sum.bytes));
  if (sum.pending) parts.push(`${sum.pending} pending`);
  return (
    <>
      <p className="summary">{parts.join(" · ")}</p>
      {shown.length === 0 && <p className="status">No uploads match “{query.trim()}”.</p>}
      {shown.length > 0 && <div className="card">
        {groupItems(collapseCopies(shown), now).map((g, n) => (
          <section key={g.label} aria-labelledby={`uploads-group-${n}`}>
            <h2 className="group" id={`uploads-group-${n}`}>{g.label}</h2>
            <ul className="entries">
              {g.items.map((item) => <Row key={item.id} item={item} label={g.label} now={now} />)}
            </ul>
          </section>
        ))}
      </div>}
    </>
  );
}

// Grey rows the height of real ones, so the page doesn't jump when the list arrives.
function Placeholder() {
  return (
    <>
      <p className="sr-only" role="status">Loading your uploads…</p>
      <div className="card" aria-hidden="true">
        <ul className="entries">
          {[60, 45, 52].map((w) => (
            <li className="entry skeleton" key={w}>
              <span className="info"><span className="bar" style={{ width: `${w}%` }} /><span className="bar thin" style={{ width: `${w / 2}%` }} /></span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

export default function Uploads() {
  const mounted = useMounted();
  const [restored, setRestored] = useState(false);
  const wallet = useWallet();
  const { items, status, error, hasNext, more, retry } = useUploads();
  useHeader(() => setRestored(true));
  const now = usePoll(items.some((i) => i.pending));
  const [query, setQuery] = useState("");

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
      {(status === "loading" || status === "idle") && <Placeholder />}
      {failed && (
        <p className="status bad" role="alert">
          {error} <button type="button" className="link" onClick={retry}>Retry</button>
        </p>
      )}
      {empty && <p>No uploads yet. <a href="./">Upload a file</a></p>}
      {(items.length >= SEARCH_FROM || query) && <Search query={query} setQuery={setQuery} shown={filterItems(items, query).length} total={items.length} hasNext={hasNext} />}
      {items.length > 0 && <List items={items} shown={filterItems(items, query)} query={query} hasNext={hasNext} now={now} />}
      {items.length > 0 && hasNext && (
        <div className="more">
          <button type="button" onClick={more} disabled={status === "more"}>{status === "more" ? "Loading…" : `Load ${PAGE_SIZE} more`}</button>
        </div>
      )}
    </div>
  );
}
