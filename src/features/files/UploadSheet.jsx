// Uploads into the open folder: choose or drop files, see what they cost, approve in Gleam.
// It uses the uploader's own list, prices and send flow, and tags each file with the folder.
import { useEffect, useRef, useState } from "react";
import { UNCONFIRMED, approvalText, formatAr, formatSize, paidTotal, planTags, priceLabel } from "../upload/logic.js";
import { fetchBalance } from "../upload/net.js";
import { sendBatch } from "../upload/send.js";
import { useUpload } from "../upload/store.js";
import Modal from "./Modal.jsx";
import { plural } from "./logic.js";

const STATE = { waiting: "Waiting", signing: "In Gleam", accepted: "Uploaded", unconfirmed: "Not confirmed" };
const stateText = (r) => (r.status === "uploading" ? (r.progress == null ? "Uploading" : `${r.progress}%`) : STATE[r.status] ?? priceLabel(r));

// Clears the list except for files whose upload was never confirmed.
export const dropSettled = () => useUpload.setState((s) => ({ rows: s.rows.filter((r) => r.status === "unconfirmed"), notice: "" }));

// The uploaded row as a listed file, shown until arweave.net lists the real one.
const toFile = (r) => ({
  id: r.id, title: r.title, fileName: r.name, label: r.title || r.name, type: r.type.toLowerCase(), size: r.size, folder: r.folder,
  time: Math.floor(Date.now() / 1000), pending: true, bundle: r.bundle ?? null,
  preview: r.type.startsWith("image/") ? URL.createObjectURL(r.file) : null,
});

export default function UploadSheet({ folder, name, address, onUploaded, onClose }) {
  const { rows: every, notice, addFiles, remove, patch, checkRow, retryPrices } = useUpload();
  const rows = every.filter((r) => !r.owner || r.owner === address);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const [over, setOver] = useState(false);
  const [balance, setBalance] = useState(null);
  const told = useRef(new Set());

  const ready = rows.filter((r) => r.status === "ready");
  const total = paidTotal(ready);
  const paid = total.state !== "none";
  const short = balance !== null && total.state === "ok" && balance < total.winston;
  const plan = planTags(ready, { customRows: [], folder });
  const started = rows.some((r) => r.status !== "ready");
  const problem = plan.problem ?? (short ? `Not enough AR: this wallet has ${formatAr(balance)} and the files need ${formatAr(total.winston)}.` : "");

  useEffect(() => {
    if (!paid) return;
    let live = true;
    fetchBalance(address).then((w) => live && setBalance(w), () => {});
    return () => { live = false; };
  }, [paid, address]);

  // A file joins the page once the network has accepted it, including one confirmed later by "Check link".
  useEffect(() => {
    const done = rows.filter((r) => r.status === "accepted" && r.id && !told.current.has(r.id));
    if (!done.length) return;
    done.forEach((r) => told.current.add(r.id));
    onUploaded(done.map(toFile));
  }, [every, address, onUploaded]);

  // An unconfirmed file may already be paid for, so it stays in the list, with its link, until it's confirmed.
  const close = () => {
    dropSettled();
    onClose(told.current.size);
  };

  const send = async () => {
    const gleam = globalThis.gleam;
    if (!gleam) return setMessage("Gleam isn't available. Reload the page and try again.");
    setMessage("");
    setRunning(true);
    ready.forEach((r) => patch(r.key, { folder, owner: address }));
    try {
      if ((await gleam.getActiveAddress()) !== address) throw new Error("Gleam is on a different wallet now. Switch back to upload here.");
      const fresh = planTags(ready, { customRows: [], folder });
      await sendBatch({ rows: ready.map((r) => ({ key: r.key, file: r.file, free: r.free, tags: fresh.tagsFor(r) })), gleam, patch, owner: address, balance });
    } catch (e) {
      setMessage(e?.message ?? String(e));
    }
    setRunning(false);
    const after = useUpload.getState().rows;
    if (ready.every((r) => after.find((x) => x.key === r.key)?.status === "accepted")) {
      // The effect above runs with the last rows before the sheet goes.
      setTimeout(() => close(), 0);
    }
  };

  return (
    <Modal label={`Upload to ${name}`} onClose={close} busy={running}>
      <h2>Upload to {name}</h2>
      <p className="lead">Anyone can see these files, and they can never be deleted.</p>
      {!running && (
        <div
          className="dropzone"
          data-over={over ? "true" : "false"}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); addFiles(e.dataTransfer.files); }}
        >
          <input id="files-upload" className="sr-only" type="file" multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          <label htmlFor="files-upload" className="pill-btn choose">{rows.length ? "Choose more files" : "Choose files"}</label>
        </div>
      )}
      {notice && <p className="status">{notice}</p>}
      {rows.length > 0 && (
        <ul className="lines">
          {rows.map((r) => (
            <li key={r.key}>
              <span className="line-name">{r.name}</span>
              <span className="line-note">{formatSize(r.size)}</span>
              <span className="line-note">{stateText(r)}</span>
              {r.status === "ready" && !running && <button type="button" className="plain x" aria-label={`Remove ${r.name}`} onClick={() => remove(r.key)}>✕</button>}
              {r.message && <span className="line-more">{r.message}</span>}
              {r.status === "unconfirmed" && <span className="line-more">{UNCONFIRMED} <button type="button" className="link" onClick={() => checkRow(r.key)}>Check link</button></span>}
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="status bad">{problem}</p>}
      {total.state === "error" && <p className="status bad">A price couldn't be loaded. <button type="button" className="link" onClick={retryPrices}>Try again</button></p>}
      <p className={message ? "status bad" : "sr-only"} role="status">{message}</p>
      {running && <p className="status">Approve in Gleam, and keep this page open until every file is done.</p>}
      {!running && ready.length > 0 && !problem && (
        <p className="status">
          {plural(ready.length, "file")}, {total.state === "ok" ? formatAr(total.winston) : total.state === "none" ? "free" : "price loading…"}. {approvalText(ready).steps.length === 1 ? "Gleam asks you to approve once." : "Gleam asks you to approve twice: once to sign, once to pay."}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" onClick={close} disabled={running}>{started ? "Close" : "Cancel"}</button>
        {(ready.length > 0 || !started) && (
          <button type="button" className="btn-primary" onClick={send} disabled={running || !ready.length || !!problem || total.state === "loading" || total.state === "error"}>
            {running ? "Uploading…" : "Approve in Gleam"}
          </button>
        )}
      </div>
      {!started && <p className="small">Want to add a license or tags? <a href="./#upload">Use the full uploader</a>.</p>}
    </Modal>
  );
}
