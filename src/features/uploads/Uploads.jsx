// My uploads: the connected wallet's files, read from arweave.net.
import { useEffect, useState } from "react";
import { useMounted } from "../../lib/mounted.js";
import { formatSize, shortAddress } from "../upload/logic.js";
import { useWallet } from "../upload/wallet.js";
import { PAGE_SIZE, SEARCH_FROM, collapseCopies, fileKind, filterItems, formatDate, formatFull, groupItems, hasThumb, newIds, pendingNote, rowTime, shortHost, summarize } from "./logic.js";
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
// Every 15 seconds instead while a just-made upload isn't listed yet.
const POLL_MS = 60_000;
const WAIT_MS = 15_000;
function usePoll(active, ms = POLL_MS) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      if (document.hidden) return;
      setNow(Date.now());
      useUploads.getState().refresh();
    };
    const id = setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [active, ms]);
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
// A row standing for repeat uploads of one file opens nothing: it expands to list every upload with its own link.
function Row({ item, label, now, fresh }) {
  const date = formatDate(item.time);
  const name = item.fileName && item.fileName !== item.label ? item.fileName : "";
  const host = useShortHost(item.id, item.pending);
  const href = host ? `https://${host}/` : `https://arweave.net/${item.id}`;
  const [open, setOpen] = useState(false);
  const copies = item.copies ?? [];
  const grouped = copies.length > 0;
  const isFresh = fresh.has(item.id) || copies.some((c) => fresh.has(c.id));
  return (
    <li className={["entry", isFresh && "fresh", grouped && "grouped", open && "open"].filter(Boolean).join(" ")} data-fresh={isFresh || undefined}>
      <Tile item={item} />
      <span className="info">
        {grouped ? (
          <button type="button" className="title" aria-expanded={open} aria-controls={`copies-${item.id}`} onClick={() => setOpen(!open)}>
            {item.label}<span className="sr-only">: uploaded more than once, {open ? "hide" : "show"} every link</span>
          </button>
        ) : (
          <a className="title" href={href} target="_blank" rel="noopener noreferrer">{item.label}<span className="sr-only"> (opens in a new tab)</span></a>
        )}
        {name && <span className="file">{name}</span>}
      </span>
      <span className="meta">
      <span className="size">{item.size != null ? formatSize(item.size) : ""}</span>
      {date ? <time className="when" dateTime={date} title={formatFull(item.time)}>{rowTime(item, label, now)}</time> : <span className="when" />}
      {grouped ? (
        <span className="where toggle" aria-hidden="true">
          {open ? "Hide links" : "Show links"}
          <svg className="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </span>
      ) : item.pending ? (
        <span className="state">
          <span className="pill" title="Waiting for arweave.net to confirm it, about 20 minutes">Pending</span>
          <span className="eta">{pendingNote(item.time, now)}</span>
        </span>
      ) : (
        <span className="where">{host ?? `arweave.net/${item.id.slice(0, 8)}…`}</span>
      )}
      </span>
      {grouped && open && (
        <ul className="copies" id={`copies-${item.id}`}>
          {[item, ...copies].map((c) => <Copy key={c.id} item={c} now={now} />)}
        </ul>
      )}
    </li>
  );
}

// One upload of a repeated file: when, whether it's confirmed, and its own link.
function Copy({ item, now }) {
  const host = useShortHost(item.id, item.pending);
  const href = host ? `https://${host}/` : `https://arweave.net/${item.id}`;
  return (
    <li>
      <span className="when">{formatFull(item.time) || "Undated"}</span>
      {item.pending && <span className="pill" title={pendingNote(item.time, now)}>Pending</span>}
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
function List({ items, shown, query, hasNext, now, fresh }) {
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
              {g.items.map((item) => <Row key={item.id} item={item} label={g.label} now={now} fresh={fresh} />)}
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
  const [fresh] = useState(() => new Set(typeof location === "undefined" ? [] : newIds(location.hash)));
  const waiting = [...fresh].filter((id) => !items.some((i) => i.id === id)).length;
  const now = usePoll(items.some((i) => i.pending) || (waiting > 0 && status === "loaded"), waiting ? WAIT_MS : POLL_MS);
  useEffect(() => {
    if (!fresh.size || status !== "loaded") return;
    document.querySelector("[data-fresh]")?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [fresh, status, waiting]);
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
  const empty = status === "loaded" && items.length === 0 && !waiting;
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
      {status === "loaded" && waiting > 0 && <p className="status" role="status">{waiting === 1 ? "Your new upload shows" : `${waiting} new uploads show`} here once arweave.net lists {waiting === 1 ? "it" : "them"}, usually within a minute.</p>}
      {items.length > 0 && <List items={items} shown={filterItems(items, query)} query={query} hasNext={hasNext} now={now} fresh={fresh} />}
      {items.length > 0 && hasNext && (
        <div className="more">
          <button type="button" onClick={more} disabled={status === "more"}>{status === "more" ? "Loading…" : `Load ${PAGE_SIZE} more`}</button>
        </div>
      )}
    </div>
  );
}
