// The uploader island: drop files, review, sign in Gleam, upload, copy links.
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useMounted } from "../../lib/mounted.js";
import { IMPLIED, LICENSES, UDL, UDL_COMMERCIAL, UDL_DERIVATION, UNCONFIRMED, approvalText, niceTitle, tagRowError, formatAr, formatSize, gleamInstallUrl, hasId, paidTotal, planTags, priceLabel, rowHeight, shortAddress } from "./logic.js";
import { fetchBalance } from "./net.js";
import { sendBatch } from "./send.js";
import { useUpload } from "./store.js";
import { useWallet } from "./wallet.js";

const ACTIVE = ["waiting", "signing", "uploading"];
const LABELS = { waiting: "Waiting", signing: "Signing in Gleam" };

function rowStatus(r) {
  if (r.status === "uploading") return r.progress == null ? "Uploading" : `Uploading ${r.progress}%`;
  if (r.status === "accepted") return r.free ? "Accepted" : "Accepted · confirming";
  if (r.status === "signed") return "Signed, not sent";
  if (r.status === "unconfirmed") return "Not confirmed";
  return LABELS[r.status] ?? "";
}

function acceptedNote(r) {
  return r.free ? "Usually served within about 10 seconds." : "The file confirms in about 20 minutes; the link works once it does.";
}

// The drop zone glides between the centre and the top right when the list fills or empties.
function moving(when, update) {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!when || still || !document.startViewTransition) return update();
  document.startViewTransition(() => flushSync(update));
}

function TitleEdit({ row, editing, setEditing, setTitle }) {
  const [draft, setDraft] = useState(row.title);
  if (editing !== row.key) {
    return <button type="button" className="title title-btn" aria-label={`Title: ${row.title}. Edit`} onClick={() => { setDraft(row.title); setEditing(row.key); }}>{row.title}</button>;
  }
  const done = (keep) => {
    if (keep) setTitle(row.key, draft.trim() || niceTitle(row.name));
    setEditing("");
  };
  return (
    <input
      className="title title-input"
      aria-label={`Title of ${row.name}`}
      value={draft}
      maxLength={200}
      autoFocus
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); }}
    />
  );
}

export default function Upload() {
  const mounted = useMounted();
  const { rows, license, udl, customRows, notice, addFiles, remove, setTitle, setLicense, setUdl, addTag, setTag, removeTag, patch, checkRow, retryPrices, reset } = useUpload();
  const wallet = useWallet();
  const [over, setOver] = useState(false);
  const [editing, setEditing] = useState("");
  const [showAdv, setShowAdv] = useState(false);
  const [added, setAdded] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState("");
  const [copied, setCopied] = useState("");
  const [balance, setBalance] = useState({ state: "idle" });
  const [installUrl, setInstallUrl] = useState("https://gleamwallet.app/download");
  const input = useRef(null);
  const reviewHead = useRef(null);

  const ready = rows.filter((r) => r.status === "ready");
  const active = rows.some((r) => ACTIVE.includes(r.status));
  const settled = rows.length > 0 && !ready.length && !active;
  const paidReady = ready.filter((r) => !r.free);
  const total = paidTotal(ready);
  const approval = approvalText(ready);
  const plan = useMemo(() => planTags(ready, { license, udl, customRows }), [ready, license, udl, customRows]);
  const connected = wallet.status === "connected";

  useEffect(() => {
    setInstallUrl(gleamInstallUrl(navigator.userAgent, location.href));
  }, []);

  // The header button is rendered by the layout; the island connects it and shows the short address.
  useEffect(() => {
    const btn = document.querySelector("[data-connect]");
    if (!btn) return;
    const onClick = () => {
      const w = useWallet.getState();
      if (w.status !== "connected") return w.connect();
      if (!useUpload.getState().rows.some((r) => r.status === "signing" || r.status === "uploading")) w.disconnect();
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
    restore();
    addEventListener("gleamWalletLoaded", restore);
    paint(useWallet.getState());
    const off = useWallet.subscribe(paint);
    return () => {
      btn.removeEventListener("click", onClick);
      removeEventListener("gleamWalletLoaded", restore);
      off();
    };
  }, []);

  const needsBalance = connected && paidReady.length > 0;
  useEffect(() => {
    if (!needsBalance) return setBalance({ state: "idle" });
    let live = true;
    setBalance({ state: "loading" });
    fetchBalance(wallet.address).then(
      (w) => live && setBalance({ state: "ok", winston: w }),
      () => live && setBalance({ state: "error" }),
    );
    return () => void (live = false);
  }, [needsBalance, wallet.address]);

  useEffect(() => {
    if (reviewing) reviewHead.current?.focus();
  }, [reviewing]);

  const insufficient = balance.state === "ok" && total.state === "ok" && balance.winston < total.winston;

  // Why the main button can't go on, or "".
  let blocked = "";
  if (!ready.length) blocked = "";
  else if (customRows.some(tagRowError)) blocked = "tags";
  else if (plan.problem) blocked = plan.problem;
  else if (total.state === "loading") blocked = "Waiting for prices.";
  else if (total.state === "error") blocked = "A price couldn't be loaded, so nothing can be signed yet.";
  else if (insufficient) blocked = `Not enough AR: this wallet has ${formatAr(balance.winston)} and the files need ${formatAr(total.winston)}.`;

  const onFiles = (fileList) => {
    const list = [...fileList];
    moving(rows.length === 0, () => {
      const n = addFiles(list);
      setAdded(n ? `${n} ${n === 1 ? "file" : "files"} added.` : "");
    });
  };

  const drop = (key) => moving(rows.length === 1, () => remove(key));

  const onDrop = (e) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer?.files?.length) onFiles(e.dataTransfer.files);
  };

  const start = async () => {
    if (!connected) {
      const a = await useWallet.getState().connect();
      if (a) setReviewing(true);
      return;
    }
    await useWallet.getState().refresh();
    setReviewing(true);
  };

  const confirm = async () => {
    const gleam = globalThis.gleam;
    const batch = useUpload.getState().rows.filter((r) => r.status === "ready");
    const { license: lic, udl: terms, customRows: custom } = useUpload.getState();
    const fresh = planTags(batch, { license: lic, udl: terms, customRows: custom });
    setReviewing(false);
    if (!gleam || fresh.problem) return setMsg(fresh.problem ?? "Gleam isn't available.");
    setRunning(true);
    setMsg("Approve in Gleam. Keep this page open until every file is done.");
    const bal = balance.state === "ok" ? balance.winston : null;
    try {
      await sendBatch({ rows: batch.map((r) => ({ key: r.key, file: r.file, free: r.free, tags: fresh.tagsFor(r) })), gleam, patch, balance: bal });
    } catch (e) {
      batch.forEach((r) => {
        const cur = useUpload.getState().rows.find((x) => x.key === r.key);
        if (cur && ACTIVE.includes(cur.status)) patch(r.key, { status: cur.id ? "unconfirmed" : "ready", message: cur.id ? "" : `Failed: ${e?.message ?? e}` });
      });
    }
    setRunning(false);
    const after = useUpload.getState().rows;
    const done = after.filter((r) => r.status === "accepted").length;
    const unc = after.filter((r) => r.status === "unconfirmed").length;
    const back = after.filter((r) => r.status === "ready").length;
    setMsg([done && `${done} accepted.`, unc && `${unc} not confirmed: check the link before uploading again.`, back && `${back} not uploaded; nothing charged.`].filter(Boolean).join(" ") || "Done.");
  };

  const copy = async (id) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? "" : c)), 2000);
    } catch {
      setMsg("Couldn't copy. Select the link and copy it by hand.");
    }
  };

  const everything = mounted ? rows : [];
  const showDrop = !running && !active && !reviewing && !settled;

  return (
    <div className="uploader">
      {showDrop && (
        <div
          className="dropzone"
          data-over={over ? "true" : "false"}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <strong>{rows.length ? "Drop more files here" : "Drop your files here"}</strong>
          <input
            ref={input}
            id="upload-files"
            className="sr-only"
            type="file"
            multiple
            onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }}
          />
          <label htmlFor="upload-files" className="pill-btn choose">Choose files</label>
        </div>
      )}

      {notice && <p className="status">{notice}</p>}

      {everything.length > 0 && (
        <ul className="bands">
          {everything.map((r) => (
            <li key={r.key} className="band" style={{ minHeight: rowHeight(r.size) }}>
              <span className="name">{r.name}</span>
              {r.status === "ready" ? <TitleEdit row={r} editing={editing} setEditing={setEditing} setTitle={setTitle} /> : <span className="title">{r.title}</span>}
              <span className="size">{formatSize(r.size)}</span>
              <span className="pill">{priceLabel(r)}</span>
              {r.status === "ready" && <button type="button" className="btn-remove" aria-label={`Remove ${r.name} from the list`} onClick={() => drop(r.key)}>✕</button>}
              {r.status !== "ready" && (
                <span className="row-state">
                  {rowStatus(r)}
                  {r.status === "uploading" && r.progress != null && <progress max="100" value={r.progress} aria-label={`Uploading ${r.name}`} />}
                </span>
              )}
              {r.status === "ready" && r.message && <span className="row-note" role="note">{r.message}</span>}
              {r.status === "accepted" && <span className="row-note">{acceptedNote(r)}</span>}
              {r.status === "signed" && <span className="row-note">{r.message} Id: <code>{r.id}</code></span>}
              {r.status === "unconfirmed" && (
                <span className="row-note warn">
                  {UNCONFIRMED}
                  {r.message && <> {r.message}</>}
                </span>
              )}
              {hasId(r) && r.status !== "signed" && (
                <span className="row-links">
                  <a className="pill" href={`https://arweave.net/${r.id}`} target="_blank" rel="noopener noreferrer">{`arweave.net/${r.id.slice(0, 8)}…`}<span className="sr-only"> (opens in a new tab)</span></a>
                  <button type="button" className="pill" onClick={() => copy(r.id)} aria-label={`Copy ID of ${r.name}`}>{copied === r.id ? "Copied" : "Copy ID"}</button>
                  {r.status === "unconfirmed" && <button type="button" className="pill" onClick={() => checkRow(r.key)}>Check link</button>}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {mounted && showAdv && ready.length > 0 && !reviewing && !running && (
        <div className="advanced" id="advanced">
          <p className="muted">Tags are public, permanent and applied to all files in this batch.</p>
          <label>
            License
            <select value={license} onChange={(e) => setLicense(e.target.value)}>
              {LICENSES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
          </label>
          {license === UDL && (
            <div className="udl">
              <label>
                Commercial use
                <select value={udl.commercial} onChange={(e) => setUdl({ commercial: e.target.value })}>
                  {UDL_COMMERCIAL.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
              <label>
                Derivatives
                <select value={udl.derivation} onChange={(e) => setUdl({ derivation: e.target.value })}>
                  {UDL_DERIVATION.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
            </div>
          )}
          {IMPLIED[license] && (
            <div className="udl">
              <label>
                Commercial use
                <select disabled value="x"><option value="x">{IMPLIED[license].commercial}</option></select>
              </label>
              <label>
                Derivatives
                <select disabled value="x"><option value="x">{IMPLIED[license].derivation}</option></select>
              </label>
            </div>
          )}
          <fieldset>
            <legend>Custom tags</legend>
            {customRows.map((t, i) => (
              <div className="tagrow" key={t.id}>
                {["name", "value"].map((field) => {
                  const err = tagRowError(t);
                  const bad = err?.field === field ? err.message : "";
                  const label = field === "name" ? "Name" : "Value";
                  return (
                    <span className="field" key={field}>
                      <input
                        aria-label={`Tag ${i + 1} ${field}`}
                        aria-invalid={bad ? "true" : undefined}
                        aria-describedby={bad && t[field] ? `tag-${t.id}-${field}` : undefined}
                        placeholder={bad || label}
                        value={t[field]}
                        onChange={(e) => setTag(t.id, { [field]: e.target.value })}
                      />
                      {bad && t[field] && <span className="field-err" id={`tag-${t.id}-${field}`}>{bad}</span>}
                    </span>
                  );
                })}
                <button type="button" className="btn-remove" aria-label={`Remove tag ${i + 1}`} onClick={() => removeTag(t.id)}>✕</button>
              </div>
            ))}
            <button type="button" onClick={addTag}>Add tag</button>
          </fieldset>
        </div>
      )}

      {mounted && ready.length > 0 && !reviewing && !running && (
        <div className="totals">
          <div>
            <div>Uploaded files can't be deleted.</div>
          </div>
          <div className="actions">
          <button type="button" className="btn-ghost" aria-expanded={showAdv} aria-controls="advanced" onClick={() => setShowAdv(!showAdv)}>
            {showAdv ? "Hide advanced" : "Advanced"}
            <svg className="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
          </button>
          <button type="button" className="btn-primary" onClick={start} disabled={!!blocked || wallet.status === "connecting"} aria-describedby={blocked && blocked !== "tags" ? "block-why" : undefined}>
            {connected ? "Review and sign" : wallet.status === "connecting" ? "Connecting…" : "Connect Gleam to sign"}
          </button>
          </div>
        </div>
      )}
      {mounted && blocked && blocked !== "tags" && !reviewing && <p className="status bad" id="block-why">{blocked}{total.state === "error" && <> <button type="button" className="link" onClick={retryPrices}>Retry prices</button></>}</p>}

      {mounted && (wallet.status === "missing" || wallet.status === "error") && (
        <p className="status bad">
          {wallet.error} {wallet.status === "missing" && <a href={installUrl}>Get Gleam</a>}
        </p>
      )}

      {mounted && reviewing && (
        <section className="review" aria-labelledby="review-h">
          <h3 id="review-h" tabIndex={-1} ref={reviewHead}>Review before signing</h3>
          <ul className="review-list">
            {ready.map((r) => (
              <li key={r.key}><span className="name">{r.name}</span> <span className="mono size">{formatSize(r.size)}</span> <span className="mono price">{priceLabel(r)}</span></li>
            ))}
            <li className="review-total"><span className="name">Total</span> <span className="mono price">{total.state === "ok" ? formatAr(total.winston) : total.state === "none" ? "0 AR" : total.state === "error" ? "Price unavailable" : "…"}</span></li>
          </ul>
          <p>{approval.heading}</p>
          <ul className="approvals">{approval.steps.map((t) => <li key={t}>{t}</li>)}</ul>
          <p className="warn-box"><strong>Uploads are public and permanent.</strong></p>
          <div className="row review-actions">
            <button type="button" onClick={() => setReviewing(false)}>Back</button>
            <button type="button" className="btn-primary" onClick={confirm}>Sign and upload</button>
          </div>
        </section>
      )}

      {mounted && settled && (
        <div className="totals">
          <div>
            <strong>{rows.some((r) => r.status === "unconfirmed") ? "Some files need a check." : rows.every((r) => r.status === "signed") ? "Signed, not sent." : "Upload finished."}</strong>
            <div>Free files are served in about 10 seconds. Paid files confirm in about 20 minutes.</div>
          </div>
          <button type="button" className="btn-dark" onClick={() => moving(true, () => { reset(); setEditing(""); setShowAdv(false); setMsg(""); })}>Upload more</button>
        </div>
      )}

      <p className="status" role="status" aria-live="polite">{mounted ? msg : ""}</p>
      <p className="sr-only" aria-live="polite">{added}</p>
    </div>
  );
}
