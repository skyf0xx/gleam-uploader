// Small shared pieces: inline status (never toasts), the pre-sign review,
// addresses, and UTC times (absolute: relative times break hydration).

const ar = (winston) => (Number(winston) / 1e12).toFixed(6);
export const utc = (d) => (d ? `${new Date(d).toISOString().slice(0, 16).replace("T", " ")} UTC` : "");

// A URL in the text becomes a link (the "get Gleam" link when no wallet is found).
export function StatusLine({ id, text, tone }) {
  const parts = typeof text === "string" ? text.split(/(https:\/\/\S+?)(?=[.,;:!?)]*(?:\s|$))/) : [text];
  return (
    <p id={id} className={`status ${tone ?? ""}`} role="status" aria-live="polite">
      {parts.map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noopener">{p}</a> : p))}
    </p>
  );
}

// "Confirmed · as of 04:20 UTC", or why the data on screen is older.
export function freshness(r, noun = "data") {
  if (r.status === "snapshot") return `Showing ${noun} from when this page was built.`;
  if (r.status === "loading") return `Loading ${noun}…`;
  if (r.status === "error") return `Couldn't load ${noun}: ${r.error?.message ?? "network error"}`;
  if (typeof navigator !== "undefined" && !navigator.onLine) return `Offline. Showing ${noun} as of ${utc(r.at)}.`;
  if (r.status === "stale") return `Couldn't refresh; showing ${noun} as of ${utc(r.at)}.`;
  const pend = r.pending.length ? ` · ${r.pending.length} pending` : "";
  return `Confirmed · as of ${utc(r.at)}${pend}`;
}

export function Addr({ value }) {
  if (!value) return null;
  return (
    <span className="addr" title={value}>
      <code>{`${value.slice(0, 4)}…${value.slice(-4)}`}</code>{" "}
      <button type="button" className="link" onClick={() => navigator.clipboard?.writeText(value)} aria-label="Copy address">
        copy
      </button>
    </span>
  );
}

// Shows exactly what will be signed before the wallet opens.
export function Review({ write }) {
  if (write.stage !== "review" && write.stage !== "wallet") return null;
  const { review } = write;
  return (
    <div className="review">
      <dl>
        <div><dt>Action</dt><dd>{review.action}</dd></div>
        {Object.entries(review.tags).map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>
        ))}
        <div><dt>Fee</dt><dd>{review.dev ? "none (dev identity)" : `${ar(review.fee)} AR`}</dd></div>
        <div><dt>Balance</dt><dd>{ar(review.balance)} AR</dd></div>
        <div><dt>From</dt><dd><Addr value={review.address} /></dd></div>
      </dl>
      <div className="row">
        <button type="button" className="primary" onClick={write.confirm} disabled={write.stage === "wallet"}>Sign and send</button>
        <button type="button" onClick={write.reset} disabled={write.stage === "wallet"}>Cancel</button>
      </div>
    </div>
  );
}
