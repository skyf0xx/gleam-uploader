// The drive: the connected wallet's files in folders and albums, read from Arweave.
// Changes collect in the bar at the bottom and go out together, with one Gleam approval.
// A share link shows one folder of any wallet, read only and with no wallet needed.
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMounted } from "../../lib/mounted.js";
import { formatSize, gleamInstallUrl } from "../upload/logic.js";
import { useHeader } from "../upload/header.js";
import { useUpload } from "../upload/store.js";
import { useWallet } from "../upload/wallet.js";
import { fileKind, formatFull } from "./arweave.js";
import Modal from "./Modal.jsx";
import Upload from "../upload/Upload.jsx";
import {
  EMPTY, NAME_MAX, ROOT, applyAll, autoView, changes, children, cover, filesIn, filesUnder, folderName, isPhoto, nameProblem, newFolderId,
  needsSave, parseHash, place, plural, search, shareHash, shareLink, sharedView, shortDate, showsPhoto, summary, trail, tree, uploadedFile,
} from "./logic.js";
import { useShare } from "./share.js";
import { allFiles, useDrive } from "./store.js";

const POLL_MS = 60_000;
const DRAG = "application/x-gleam-files";
const link = (f) => `https://arweave.net/${f.id}`;

function usePlace() {
  const [at, setAt] = useState(() => parseHash(typeof location === "undefined" ? "" : location.hash));
  useEffect(() => {
    const read = () => setAt(parseHash(location.hash));
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  return at;
}
const open = (folder) => { location.hash = folder === ROOT ? "" : `f=${folder}`; };
const openUpload = (folder) => { location.hash = folder === ROOT ? "upload" : `upload=${folder}`; };
// Drops the upload rows that don't pass `keep`.
const keepRows = (keep) => useUpload.setState((u) => ({ rows: u.rows.filter(keep), notice: "" }));

const FolderIcon = ({ size = 20, stroke = 2.5 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinejoin="round" aria-hidden="true"><path d="M3 6h6l2 3h10v10H3z" /></svg>
);

// A photo, or a tile with the file's extension when it can't be shown. `onRatio` gets width / height once known.
function Picture({ file, onRatio, full = false }) {
  const [broken, setBroken] = useState(false);
  const { kind, label } = fileKind(file.type, file.fileName);
  if (!broken && (showsPhoto(file) || (full && isPhoto(file)))) {
    return (
      <img
        src={file.preview ?? link(file)}
        alt={full ? file.name : ""}
        loading={full ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        onLoad={(e) => onRatio?.(e.target.naturalWidth / e.target.naturalHeight || 1)}
        onError={() => setBroken(true)}
      />
    );
  }
  return <span className="tile" data-kind={kind} aria-hidden="true">{label}</span>;
}

// Makes an element take files dragged from the list.
function useDrop(onFiles) {
  const [over, setOver] = useState(false);
  const mine = (e) => e.dataTransfer.types.includes(DRAG);
  return {
    "data-over": over ? "true" : undefined,
    onDragOver: (e) => { if (mine(e)) { e.preventDefault(); setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: (e) => {
      if (!mine(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(false);
      onFiles(JSON.parse(e.dataTransfer.getData(DRAG)));
    },
  };
}

// Without onMove, a crumb or folder takes no dropped files.
function Crumb({ id, name, onMove, onOpen = open }) {
  const drop = useDrop((ids) => onMove(ids, id));
  return <li><button type="button" className="plain crumb" onClick={() => onOpen(id)} {...(onMove && drop)}>{name}</button></li>;
}

// `failed` leaves out "Empty" when files didn't load; `partial` leaves out the count while more may come.
function FolderTile({ folder, files, failed, partial, onMove, onOpen = open }) {
  const drop = useDrop((ids) => onMove(ids, folder.id));
  const pics = cover(files);
  return (
    <li>
      <button type="button" className="plain folder" onClick={() => onOpen(folder.id)} {...(onMove && drop)}>
        <span className="cover" data-count={pics.length}>
          {pics.length ? pics.map((f) => <Picture key={f.id} file={f} />) : <FolderIcon size={52} stroke={1.8} />}
        </span>
        <span className="folder-text"><strong>{folder.name}</strong>{!partial && (files.length > 0 || !failed) && <span>{files.length ? plural(files.length, "file") : "Empty"}</span>}</span>
      </button>
    </li>
  );
}

function Check({ file, on, toggle }) {
  return (
    <button type="button" className="plain check" aria-label={`Select ${file.name}`} aria-pressed={on} onClick={() => toggle(file.id)}>
      <span aria-hidden="true">{on ? "✓" : ""}</span>
    </button>
  );
}

// `readOnly` files have no selection circle and can't be dragged.
function Photo({ file, on, picking, toggle, view, drag, readOnly }) {
  const [ratio, setRatio] = useState(1.3);
  const r = Math.min(2.4, Math.max(0.6, ratio));
  return (
    <li className="photo" data-on={on || undefined} style={{ flex: `${r} 1 ${Math.round(r * 170)}px` }} draggable={!readOnly} onDragStart={drag && ((e) => drag(e, file.id))}>
      <button type="button" className="plain shot" aria-label={picking ? `Select ${file.name}` : `Open ${file.name}`} onClick={() => (picking ? toggle(file.id) : view(file.id))}>
        <Picture file={file} onRatio={setRatio} />
        {!showsPhoto(file) && <span className="shot-name">{file.name}</span>}
      </button>
      {!readOnly && <Check file={file} on={on} toggle={toggle} />}
      {file.pending && <span className="pill pending-pill">Pending</span>}
    </li>
  );
}

function Row({ file, on, picking, toggle, view, drag, where, readOnly }) {
  return (
    <li className="file-row" data-on={on || undefined} draggable={!readOnly} onDragStart={drag && ((e) => drag(e, file.id))}>
      {!readOnly && <Check file={file} on={on} toggle={toggle} />}
      <span className="mini"><Picture file={file} /></span>
      <span className="file-main">
        {picking ? (
          <button type="button" className="plain file-name" onClick={() => toggle(file.id)}>{file.name}</button>
        ) : isPhoto(file) ? (
          <button type="button" className="plain file-name" onClick={() => view(file.id)}>{file.name}</button>
        ) : (
          <a className="file-name" href={link(file)} target="_blank" rel="noopener noreferrer" draggable={false}>{file.name}<span className="sr-only"> (opens in a new tab)</span></a>
        )}
        {where && <span className="file-where">in {where}</span>}
      </span>
      {file.pending && <span className="pill pending-pill" title="Waiting for arweave.net to confirm it, about 20 minutes">Pending</span>}
      <span className="file-size">{file.size != null ? formatSize(file.size) : ""}</span>
      <time className="file-date" title={formatFull(file.time)}>{shortDate(file.time)}</time>
    </li>
  );
}

function CopyLink({ file, className }) {
  const [state, setState] = useState("");
  useEffect(() => setState(""), [file.id]);
  const copy = () => navigator.clipboard.writeText(link(file)).then(() => setState("Link copied"), () => setState("Couldn't copy"));
  return <button type="button" className={className} onClick={copy}><span role="status">{state || "Copy link"}</span></button>;
}

function Viewer({ file, photos, show, onMove, onClose }) {
  const at = photos.findIndex((f) => f.id === file.id);
  const step = (n) => photos.length > 1 && show(photos[(at + n + photos.length) % photos.length].id);
  const onKey = (e) => {
    if (e.key === "ArrowLeft") step(-1);
    if (e.key === "ArrowRight") step(1);
  };
  return (
    <Modal label={file.name} onClose={onClose} className="viewer">
      <div className="viewer-in" onKeyDown={onKey}>
        <div className="viewer-top">
          <div className="viewer-title"><strong>{file.name}</strong><span>{[file.size != null && formatSize(file.size), shortDate(file.time), photos.length > 1 && `${at + 1} of ${photos.length}`].filter(Boolean).join(", ")}</span></div>
          <div className="viewer-actions">
            <CopyLink file={file} className="btn-ghost" />
            <a className="pill-btn btn-ghost" href={link(file)} target="_blank" rel="noopener noreferrer">Open original</a>
            {onMove && <button type="button" className="btn-ghost" onClick={() => onMove([file.id])}>Move to…</button>}
            <button type="button" className="btn-primary" onClick={onClose} autoFocus>Close</button>
          </div>
        </div>
        <div className="viewer-stage">
          {photos.length > 1 && <button type="button" className="btn-ghost" aria-label="Previous photo" onClick={() => step(-1)}>←</button>}
          <div className="viewer-pic"><Picture key={file.id} file={file} full /></div>
          {photos.length > 1 && <button type="button" className="btn-ghost" aria-label="Next photo" onClick={() => step(1)}>→</button>}
        </div>
      </div>
    </Modal>
  );
}

// New folder, rename folder and rename file: one name field.
function NameDialog({ title, text, start = "", label = "Name", okText, check, onOk, onClose, extra }) {
  const [name, setName] = useState(start);
  const [tried, setTried] = useState(false);
  const problem = check(name);
  const submit = (e) => {
    e.preventDefault();
    if (problem) return setTried(true);
    onOk(name.trim());
  };
  return (
    <Modal label={title} onClose={onClose}>
      <form onSubmit={submit}>
        <h2>{title}</h2>
        <p className="lead">{text}</p>
        <label>{label}<input value={name} maxLength={200} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} aria-invalid={tried && problem ? "true" : undefined} aria-describedby="name-problem" /></label>
        <p className="status bad" id="name-problem" role="status">{tried ? problem : ""}</p>
        {extra}
        <div className="modal-actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit" className="btn-primary">{okText}</button></div>
      </form>
    </Modal>
  );
}

function MoveDialog({ index, files, onPick, onNew, onClose }) {
  const places = [{ id: ROOT, name: "Files", depth: 0 }, ...tree(index)];
  return (
    <Modal label="Move to" onClose={onClose} className="modal sheet">
      <h2>Move {plural(files.length, "file")} to</h2>
      <p className="lead">Links to your files stay the same.</p>
      <ul className="targets">
        {places.map((p) => {
          const here = files.every((f) => f.folder === p.id);
          return (
            <li key={p.id}>
              <button type="button" disabled={here} style={{ paddingLeft: `${14 + Math.min(p.depth, 6) * 20}px` }} onClick={() => onPick(p.id)}>
                <FolderIcon /><span>{p.name}{here ? " (here now)" : ""}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="modal-actions"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="btn-primary" onClick={onNew}>New folder</button></div>
    </Modal>
  );
}

function ReviewDialog({ rows, saving, error, onSave, onClose }) {
  return (
    <Modal label="Save changes" onClose={onClose} busy={saving}>
      <h2>Save {plural(rows.length, "change")}</h2>
      <p className="lead">Gleam will ask you to approve once. Saving is free. Folder names and file names are public, like your files.</p>
      <ul className="lines">{rows.map((r) => <li key={r.key}><span className="line-name">{r.text}</span><span className="line-note">{r.note}</span></li>)}</ul>
      <p className="status bad" role="alert">{error}</p>
      <div className="modal-actions">
        <button type="button" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="button" className="btn-primary" onClick={onSave} disabled={saving}>{saving ? "Saving…" : "Approve in Gleam"}</button>
      </div>
    </Modal>
  );
}

function ShareDialog({ name, url, unsaved, onSave, onClose }) {
  const [state, setState] = useState("");
  const copy = () => navigator.clipboard.writeText(url).then(() => setState("copied"), () => setState("failed"));
  if (unsaved) {
    return (
      <Modal label="Save first" onClose={onClose}>
        <h2>Save first</h2>
        <p className="lead">A shared folder shows only what's saved, and “{name}” has changes that aren't. Save them, then share it.</p>
        <div className="modal-actions"><button type="button" onClick={onClose}>Cancel</button><button type="button" className="btn-primary" onClick={onSave}>Save changes</button></div>
      </Modal>
    );
  }
  return (
    <Modal label={`Share ${name}`} onClose={onClose}>
      <h2>Share “{name}”</h2>
      <p className="lead">Anyone with the link can see this folder and the folders in it, without a wallet. Hidden files are left out.</p>
      <ul className="warnings">
        <li>The link shows your wallet address.</li>
        <li>Your other files are public on Arweave too, and anyone with your address can find them.</li>
        <li>You can't revoke the link. It shows what you save in this folder from now on.</li>
      </ul>
      <p className="lead">Something you just saved or uploaded can take a few minutes to show.</p>
      {state === "failed" && <label>Couldn't copy. Copy the link from here<input value={url} readOnly autoFocus onFocus={(e) => e.target.select()} /></label>}
      <p className="status" role="status">{state === "copied" ? "Link copied" : ""}</p>
      <div className="modal-actions"><button type="button" onClick={onClose}>Close</button><button type="button" className="btn-primary" onClick={copy}>Copy link</button></div>
    </Modal>
  );
}

// One folder of the wallet in the link, read only: nothing here signs, changes or needs a wallet.
function Shared({ share }) {
  const s = useShare();
  const [viewing, setViewing] = useState(null);
  const { owner, root, at, invalid } = share;
  // Another link from the same wallet reads again, as its folder may be newer than the copy loaded. Subfolders don't.
  useEffect(() => { if (owner) useShare.getState().load(owner, root); }, [owner, root]);
  useEffect(() => setViewing(null), [root, at]);

  // The store may still hold what another link loaded until the load above starts.
  const current = s.owner === owner && s.root === root;
  const status = current ? s.status : "loading";
  const index = current ? s.index : undefined;
  const seenIn = index ? sharedView(index, s.items, root, at) : null;

  const message = (title, text, retry) => (
    <div className="drive">
      <div className="top"><h1>Shared folder</h1></div>
      <div className="empty"><strong>{title}</strong><p>{text}</p>{retry && <button type="button" onClick={s.retry}>Try again</button>}</div>
    </div>
  );
  if (invalid) return message("This link doesn't work", "Part of it is missing or changed. Ask for the link again.");
  if (index === null) return message("No saved folders yet", "arweave.net lists none for this address. A recent save can take a few minutes to show.", true);
  if (index && !seenIn) return message("Folder not found", "Its owner may have removed it. A recent save can take a few minutes to show.", true);
  if (!seenIn) {
    return (
      <div className="drive">
        <div className="top"><div><h1>Shared folder</h1>{status === "loading" && <p className="sum" role="status">Loading this folder…</p>}</div></div>
        {status === "error"
          ? <p className="notice" role="alert"><strong>This folder couldn't load.</strong> {s.error} <button type="button" className="link" onClick={s.retry}>Try again</button></p>
          : <ul className="folders" aria-hidden="true">{[1, 2, 3, 4].map((n) => <li key={n}><span className="ghost" /></li>)}</ul>}
      </div>
    );
  }

  const { folder, subfolders, here, files, crumbs } = seenIn;
  const complete = status === "loaded";
  const go = (id) => { location.hash = shareHash(owner, root, id); };
  const view = autoView(folder, here);
  const photos = here.filter(isPhoto);
  const inGrid = view === "album" ? photos : [];
  const inRows = view === "album" ? here.filter((f) => !isPhoto(f)) : here;
  const seen = here.find((f) => f.id === viewing);
  const shown = { readOnly: true, view: setViewing };
  return (
    <div className="drive">
      {crumbs.length > 0 && <nav aria-label="Folders"><ol className="crumbs">{crumbs.map((c) => <Crumb key={c.id} id={c.id} name={c.name} onOpen={go} />)}</ol></nav>}
      <div className="top">
        <div>
          <h1>{folderName(index, folder)}</h1>
          <p className="sum">{complete ? summary(subfolders.length, here) : status === "loading" ? "Loading files…" : ""}</p>
          <p className="sum">A shared folder. You can look, not change.</p>
        </div>
      </div>

      {status === "error" && <p className="notice" role="alert"><strong>{here.length ? "Some files couldn't load." : "Files couldn't load."}</strong> {s.error} <button type="button" className="link" onClick={s.retry}>Try again</button></p>}

      {subfolders.length > 0 && (
        <ul className="folders" aria-label="Folders">
          {subfolders.map((f) => <FolderTile key={f.id} folder={f} files={filesUnder(files, index, f.id)} partial={!complete} onOpen={go} />)}
        </ul>
      )}
      {inGrid.length > 0 && (
        <section>
          {(subfolders.length > 0 || inRows.length > 0) && <h2 className="part">Photos</h2>}
          <ul className="photos">
            {inGrid.map((f) => <Photo key={f.id} file={f} {...shown} />)}
            <li className="filler" aria-hidden="true" />
          </ul>
        </section>
      )}
      {inRows.length > 0 && (
        <section>
          {(subfolders.length > 0 || inGrid.length > 0) && <h2 className="part">{inGrid.length ? "Other files" : "Files"}</h2>}
          <ul className="file-list">{inRows.map((f) => <Row key={f.id} file={f} {...shown} />)}</ul>
        </section>
      )}
      {complete && !subfolders.length && !here.length && <div className="empty"><strong>This folder is empty</strong></div>}

      {seen && <Viewer file={seen} photos={photos} show={setViewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function Connect({ wallet }) {
  const [url, setUrl] = useState("https://gleamwallet.app/download");
  useEffect(() => setUrl(gleamInstallUrl(navigator.userAgent, location.href)), []);
  const failed = wallet.status === "missing" || wallet.status === "error";
  return (
    <div className="empty">
      <strong>Connect Gleam to see your files</strong>
      <p className={failed ? "status bad" : ""}>{failed ? wallet.error : "They're read straight from Arweave. Nothing is stored here."}</p>
      {wallet.status === "missing" ? <a className="pill-btn btn-primary" href={url}>Get Gleam</a> : (
        <button type="button" className="btn-primary" onClick={() => useWallet.getState().connect()} disabled={wallet.status === "connecting"}>{wallet.status === "connecting" ? "Connecting…" : "Connect Gleam"}</button>
      )}
    </div>
  );
}

function Drive({ address }) {
  const s = useDrive();
  const at = usePlace();
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState([]);
  const [picking, setPicking] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [flash, setFlash] = useState("");
  const [slot, setSlot] = useState(null);
  const held = useRef(null);

  useEffect(() => setSlot(document.querySelector("[data-search-slot]")), []);
  useEffect(() => {
    if (useDrive.getState().address === address) return;
    keepRows((r) => r.status === "unconfirmed");
    useDrive.getState().load(address);
  }, [address]);
  const rows = useUpload((u) => u.rows);
  const uploading = rows.some((r) => ["signing", "waiting", "uploading", "unconfirmed"].includes(r.status));
  // An accepted upload joins the files at once, even if the uploader has been left.
  useEffect(() => {
    const have = new Set(useDrive.getState().recent.map((f) => f.id));
    const done = rows.filter((r) => r.status === "accepted" && r.owner === address && !have.has(r.id));
    if (done.length) useDrive.getState().addRecent(done.map((r) => uploadedFile(r, r.type.startsWith("image/") ? URL.createObjectURL(r.file) : null)));
  }, [rows, address]);
  useEffect(() => {
    if (!at.upload) keepRows((r) => r.status !== "accepted");
  }, [at.upload]);

  const base = s.base?.index ?? EMPTY;
  const items = useMemo(() => allFiles(s), [s.listed, s.recent]);
  const draft = useMemo(() => applyAll(base, s.ops), [base, s.ops]);
  const files = useMemo(() => place(items, draft), [items, draft]);
  const unsaved = useMemo(() => changes(base, draft, items), [base, draft, items]);

  const q = query.trim();
  const folder = draft.folders.some((f) => f.id === at.folder) ? at.folder : ROOT;
  const mode = at.upload ? "upload" : q ? "search" : at.hidden ? "hidden" : "folder";
  const hidden = files.filter((f) => f.hidden);
  const here = mode === "search" ? search(files, q) : mode === "hidden" ? hidden : filesIn(files, folder);
  const subfolders = mode === "search" ? tree(draft).filter((f) => f.name.toLowerCase().includes(q.toLowerCase())) : mode === "hidden" ? [] : children(draft, folder);
  // The automatic view is decided once per visit to a folder, so moving photos out doesn't flip it midway.
  if (mode === "folder" && s.files === "loaded" && here.length && held.current?.folder !== folder) held.current = { folder, view: autoView(folder, here) };
  const auto = held.current?.folder === folder ? held.current.view : autoView(folder, here);
  if (mode === "upload") held.current = null;
  const view = mode === "folder" ? auto : "list";
  const photos = here.filter(isPhoto);
  const inGrid = view === "album" ? photos : [];
  const inRows = view === "album" ? here.filter((f) => !isPhoto(f)) : here;
  const selected = files.filter((f) => sel.includes(f.id));
  const seen = files.find((f) => f.id === viewing);
  const title = mode === "search" ? "Search" : mode === "hidden" ? "Hidden" : folderName(draft, folder);
  const loading = s.folders === "loading" || s.folders === "idle" || (s.files === "loading" && !items.length) || s.files === "idle";
  // Without the saved folders on screen, changes could rebuild what already exists.
  const locked = s.folders !== "loaded";
  const busy = s.saving;

  const clear = () => { setSel([]); setPicking(false); };
  useEffect(() => { clear(); setViewing(null); setFlash(""); setDialog((d) => (d?.t === "review" ? d : null)); }, [at.folder, at.hidden, at.upload, q]);
  useEffect(() => { if (at.folder || at.hidden || at.upload) setQuery(""); }, [at.folder, at.hidden, at.upload]);

  useEffect(() => {
    if (!unsaved.length && !busy && !uploading) return;
    const warn = (e) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [unsaved.length > 0, busy, uploading]);

  useEffect(() => {
    const tick = () => { if (!document.hidden) useDrive.getState().refresh(); };
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, []);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(""), 6000);
    return () => clearTimeout(id);
  }, [flash]);

  const act = (...ops) => { s.act(...ops); clear(); setDialog(null); setViewing(null); setFlash(""); };
  const move = (ids, to) => {
    if (locked) return;
    const going = files.filter((f) => ids.includes(f.id) && f.folder !== to).map((f) => f.id);
    if (going.length) act({ t: "move", ids: going, to });
  };
  const toggle = (id) => { setFlash(""); setSel((now) => (now.includes(id) ? now.filter((i) => i !== id) : [...now, id])); };
  const drag = (e, id) => {
    e.dataTransfer.setData(DRAG, JSON.stringify(sel.includes(id) ? sel : [id]));
    e.dataTransfer.effectAllowed = "move";
  };
  const save = async () => {
    if (await s.save(globalThis.gleam)) {
      setDialog(null);
      setFlash("Saved. Your folders are on Arweave.");
    }
  };
  const target = mode === "folder" ? folder : ROOT;

  const shared = { picking: picking || sel.length > 0, toggle, view: setViewing, drag };
  const hasFiles = (e) => e.dataTransfer.types.includes("Files");
  const bar = sel.length ? "select" : unsaved.length ? "save" : flash ? "flash" : "";

  return (
    <div
      className="drive"
      data-picking={shared.picking || undefined}
      data-bar={bar || undefined}
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        useUpload.getState().addFiles(e.dataTransfer.files);
        if (!at.upload) openUpload(target);
      }}
    >
      {slot && createPortal(
        <><label className="sr-only" htmlFor="files-search">Search your files</label><input id="files-search" className="files-search" type="search" placeholder="Search your files" value={query} onChange={(e) => { setQuery(e.target.value); if (at.upload) open(ROOT); }} autoComplete="off" /></>,
        slot,
      )}

      {mode === "upload" ? (
        <>
          <nav aria-label="Folders"><ol className="crumbs">
            {[{ id: ROOT, name: "Files" }, ...(folder === ROOT ? [] : [...trail(draft, folder), { id: folder, name: folderName(draft, folder) }])].map((c) => <Crumb key={c.id} id={c.id} name={c.name} onMove={move} />)}
          </ol></nav>
          <section data-feature="upload" aria-labelledby="upload-title">
            <div className="intro">
              <h1 id="upload-title">Upload to {folderName(draft, folder)}</h1>
            </div>
            <Upload folder={folder} onDone={() => open(folder)} />
          </section>
        </>
      ) : (
        <>
        {mode !== "folder" || folder !== ROOT ? (
          <nav aria-label="Folders"><ol className={mode === "search" ? "crumbs solo" : "crumbs"}>
            {mode === "search"
              ? <li><button type="button" className="plain crumb" onClick={() => setQuery("")}>Clear search</button></li>
              : [{ id: ROOT, name: "Files" }, ...(mode === "folder" ? trail(draft, folder) : [])].map((c) => <Crumb key={c.id} id={c.id} name={c.name} onMove={move} />)}
          </ol></nav>
        ) : null}

        <div className="top">
          <div>
            <h1>{title}</h1>
            <p className="sum">
              {loading ? "Loading your files…" : mode === "search" ? plural(here.length + subfolders.length, "match", "matches") : mode === "hidden" ? `${plural(hidden.length, "file")} hidden from your folders. Anyone with a link can still open them.` : s.error && !subfolders.length && !here.length ? "" : summary(subfolders.length, here)}
              {mode === "folder" && folder !== ROOT && !locked && <> <button type="button" className="link" onClick={() => setDialog({ t: "folder" })}>Edit folder</button></>}
            </p>
          </div>
          <div className="tools">
            {here.length > 0 && <button type="button" className="phone-only" onClick={() => (shared.picking ? clear() : setPicking(true))}>{shared.picking ? "Cancel" : "Select"}</button>}
            {mode === "folder" && folder !== ROOT && <button type="button" onClick={() => setDialog({ t: "share" })} disabled={locked || s.files !== "loaded" || busy}>Share</button>}
            {mode === "folder" && <button type="button" onClick={() => setDialog({ t: "new" })} disabled={locked}>New folder</button>}
            {mode === "folder" && <button type="button" className="btn-primary" onClick={() => openUpload(folder)}>Upload</button>}
          </div>
        </div>

        {s.folderError && !s.error && <p className="notice" role="alert"><strong>Your folders couldn't load Files may look unsorted.</strong> {s.folderError} <button type="button" className="link" onClick={s.retry}>Try again</button></p>}
        {s.recovered && unsaved.length > 0 && <p className="notice" role="status"><strong>Another device saved at the same time.</strong> Your last changes are back in the list. Save again to keep them.</p>}
        {s.error && <p className="notice" role="alert"><strong>{here.length ? "Some files couldn't load." : "Your files couldn't load."}</strong> {s.error} <button type="button" className="link" onClick={s.retry}>Try again</button></p>}

        {loading ? <ul className="folders" aria-hidden="true">{[1, 2, 3, 4].map((n) => <li key={n}><span className="ghost" /></li>)}</ul> : (
          <>
            {subfolders.length > 0 && (
              <ul className="folders" aria-label="Folders">
                {subfolders.map((f) => <FolderTile key={f.id} folder={f} files={filesUnder(files, draft, f.id)} failed={!!s.error} onMove={move} />)}
              </ul>
            )}
            {inGrid.length > 0 && (
              <section>
                {(subfolders.length > 0 || inRows.length > 0) && <h2 className="part">Photos</h2>}
                <ul className="photos">
                  {inGrid.map((f) => <Photo key={f.id} file={f} on={sel.includes(f.id)} {...shared} />)}
                  <li className="filler" aria-hidden="true" />
                </ul>
              </section>
            )}
            {inRows.length > 0 && (
              <section>
                {(subfolders.length > 0 || inGrid.length > 0) && <h2 className="part">{mode !== "folder" ? "Files" : folder === ROOT ? "Not in a folder" : inGrid.length ? "Other files" : "Files"}</h2>}
                <ul className="file-list">{inRows.map((f) => <Row key={f.id} file={f} on={sel.includes(f.id)} where={mode === "folder" || f.folder === ROOT ? "" : folderName(draft, f.folder)} {...shared} />)}</ul>
              </section>
            )}
            {!subfolders.length && !here.length && !(mode === "folder" && s.error) && (
              <div className="empty">
                <strong>{mode === "search" ? "No files match" : mode === "hidden" ? "Nothing is hidden" : folder === ROOT ? "No files yet" : "This folder is empty"}</strong>
                <p>{mode === "search" ? "Try another name." : mode === "hidden" ? "Files you hide are kept here, and you can show them again." : folder === ROOT ? "Upload a file, or drop some here." : "Upload here, or move some files in."}</p>
              </div>
            )}
            {s.files === "loading" && <p className="status" role="status">Loading more. {plural(items.length, "file")} so far.</p>}
            {mode === "folder" && folder === ROOT && (
              <p className="foot">
                {hidden.length > 0 && <button type="button" className="link" onClick={() => { location.hash = "hidden"; }}>Hidden ({hidden.length})</button>}
                </p>
            )}
          </>
        )}

        </>
      )}

      {bar && (
        <div className="bar" data-kind={bar}>
          <div className="wrap">
            <strong role="status">{bar === "select" ? `${sel.length} selected` : bar === "save" ? plural(unsaved.length, "unsaved change") : flash}</strong>
            {bar === "select" && (
              <div className="bar-actions">
                <button type="button" className="btn-ghost" onClick={clear}>Cancel</button>
                {selected.length === 1 && <CopyLink file={selected[0]} className="btn-ghost" />}
                {selected.length === 1 && <button type="button" className="btn-ghost" onClick={() => setDialog({ t: "rename" })} disabled={locked}>Rename</button>}
                <button type="button" className={mode === "hidden" ? "btn-primary" : "btn-ghost"} onClick={() => act({ t: "hide", ids: sel, hidden: mode !== "hidden" })} disabled={locked}>{mode === "hidden" ? "Show again" : "Hide"}</button>
                {mode !== "hidden" && <button type="button" className="btn-primary" onClick={() => setDialog({ t: "move", ids: sel })} disabled={locked}>Move to…</button>}
              </div>
            )}
            {bar === "save" && (
              <div className="bar-actions">
                <button type="button" className="btn-ghost" onClick={s.discard}>Discard</button>
                <button type="button" className="btn-primary" onClick={() => setDialog({ t: "review" })}>Save changes</button>
              </div>
            )}
          </div>
        </div>
      )}

      {seen && !dialog && <Viewer file={seen} photos={photos} show={setViewing} onMove={(ids) => setDialog({ t: "move", ids })} onClose={() => setViewing(null)} />}
      {dialog?.t === "share" && folder !== ROOT && <ShareDialog name={folderName(draft, folder)} url={shareLink(location.href, address, folder)} unsaved={needsSave(base, draft, items, folder)} onSave={() => setDialog({ t: "review" })} onClose={() => setDialog(null)} />}
      {dialog?.t === "new" && (
        <NameDialog
          title="New folder"
          text={dialog.ids ? `It goes in ${folderName(draft, target)}, with ${plural(dialog.ids.length, "file")} moved in.` : `It goes in ${folderName(draft, target)}.`}
          okText="Create folder"
          check={(n) => nameProblem(draft, target, n)}
          onOk={(name) => {
            const id = newFolderId();
            act({ t: "addFolder", id, name, parent: target }, ...(dialog.ids ? [{ t: "move", ids: dialog.ids, to: id }] : []));
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.t === "folder" && (
        <NameDialog
          title="Edit folder"
          text={`Removing it moves everything inside to ${folderName(draft, trail(draft, folder).at(-1)?.id ?? ROOT)}.`}
          start={folderName(draft, folder)}
          okText="Rename"
          check={(n) => nameProblem(draft, trail(draft, folder).at(-1)?.id ?? ROOT, n, folder)}
          onOk={(name) => act({ t: "renameFolder", id: folder, name })}
          onClose={() => setDialog(null)}
          extra={<button type="button" className="link" onClick={() => {
            const up = trail(draft, folder).at(-1)?.id ?? ROOT;
            act({ t: "removeFolder", id: folder, files: files.filter((f) => f.folder === folder).map((f) => f.id) });
            open(up);
          }}>Remove this folder</button>}
        />
      )}
      {dialog?.t === "rename" && selected[0] && (
        <NameDialog
          title="Rename"
          text="Only the name in Gleam Files changes. The original name stays on Arweave."
          start={selected[0].name}
          okText="Rename"
          check={(n) => (!n.trim() ? "Give the file a name." : n.trim().length > NAME_MAX ? `Use up to ${NAME_MAX} characters.` : "")}
          onOk={(name) => act({ t: "rename", id: selected[0].id, name })}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.t === "move" && <MoveDialog index={draft} files={files.filter((f) => dialog.ids.includes(f.id))} onPick={(to) => move(dialog.ids, to)} onNew={() => setDialog({ t: "new", ids: dialog.ids })} onClose={() => setDialog(null)} />}
      {dialog?.t === "review" && <ReviewDialog rows={unsaved} saving={busy} error={s.saveError} onSave={save} onClose={() => setDialog(null)} />}
    </div>
  );
}

export default function Files() {
  const mounted = useMounted();
  const [restored, setRestored] = useState(false);
  const wallet = useWallet();
  const { share } = usePlace();
  useHeader({
    onRestored: () => setRestored(true),
    canDisconnect: () => !useDrive.getState().saving && !useUpload.getState().rows.some((r) => ["signing", "waiting", "uploading"].includes(r.status)),
  });
  const connected = wallet.status === "connected" && !!wallet.address;
  useEffect(() => {
    if (!connected) useDrive.getState().reset();
  }, [connected]);

  // A share link comes first: it shows the same with or without a wallet, and never waits for one.
  if (mounted && share) return <Shared key={share.owner ?? ""} share={share} />;
  if (mounted && connected) return <Drive key={wallet.address} address={wallet.address} />;
  return (
    <div className="drive">
      <div className="top"><h1>Files</h1></div>
      {mounted && restored && <Connect wallet={wallet} />}
    </div>
  );
}
