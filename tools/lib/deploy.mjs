// Deploy: the only step that signs, spends AR, or publishes anything.
//
//   1. Preflight, free: the ship check, then the bundle run on arweave.net's
//      real lua@5.3a with the code inline (nothing uploaded).
//   2. The plan: every step, its cost, and what is permanent. --plan stops here.
//   3. Gleam rounds, each one click in the signing page:
//        process (new or changed code): module upload, then spawn
//        front end: share image (if og/og.png), files, manifest; the stable
//          link (create once, then move to each new manifest); a linked name,
//          moved to the new manifest; SetFrontend when an
//          earlier front end exists for the same process
//        back end only: llms.txt, so others can find the reads and tags
//   4. Waits until this version and the stable link serve the new build, and
//      on the first deploy for the stable link's short form, then prints the links.
// deploy.json records what is live; commit it.
import crypto from "node:crypto";
import fs from "node:fs";
import { bundle } from "./bundle.mjs";
import { build, check } from "./checks.mjs";
import { startGleamSession } from "./gleam-sign.mjs";
import { llms } from "./llms.mjs";
import { resolveName } from "./names.mjs";
import { at, creditText, hasFrontend, hasProcess, loadApp, loadDeploy, saveDeploy } from "./paths.mjs";
import { client } from "./process-client.mjs";
import { plan, postItem, publishDir, publishFile, record, rounds, sandbox, arweave } from "./publish.mjs";
import { createItem, findShort, moveItem, nextTimestamp, record as referenceRecord } from "./reference.mjs";
import { ARWEAVE, readBase, target } from "./target.mjs";

// Measured on arweave.net; permaweb-deploy's timing table carries the same numbers.
const TIMES = { create: "about 10 s", move: "about 1 min", short: "about 4 min, up to about 20" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ar = (w) => arweave.ar.winstonToAr(String(w));
// The site's file rounds plus its manifest's, from whatever dist/ holds now.
const siteRounds = () => (fs.existsSync(at("dist/index.html")) ? rounds(plan(at("dist")).files) || 1 : 1) + 1;

// Runs the bundle on arweave.net without uploading it: the code is the body
// of a POST to ~lua@5.3a, on a fresh state. Proves it loads and runs on the
// node's Lua (luerl, 5.3), which local tests (Lua 5.4) can't. Free.
export async function remoteCheck(code, { log = console.log } = {}) {
  const post = async (path) => {
    let last;
    for (let i = 0; i < 6; i++) {
      try {
        const res = await fetch(`${ARWEAVE}/~lua@5.3a/${path}`, { method: "POST", headers: { "content-type": "application/lua" }, body: code, signal: AbortSignal.timeout(30_000) });
        const text = await res.text();
        if (res.ok) return JSON.parse(text);
        last = new Error(`HTTP ${res.status}: ${(text.match(/Error details:\s*([\s\S]*?)<\/pre>/)?.[1] ?? text).replace(/\s+/g, " ").slice(0, 300)}`);
        if (res.status === 400 || res.status === 422) break;
      } catch (e) {
        last = e; // arweave.net is a pool: a retry usually reaches a healthy member
      }
      await sleep(1500 * (i + 1));
    }
    throw new Error(`remote check failed: ${last.message}`);
  };
  const config = await post("read&action=Config/body");
  if (config.error) throw new Error(`remote check: Config answered ${config.error}`);
  const view = await post("json/body");
  if (view["last-error"]) throw new Error(`remote check: ${view["last-error"]}`);
  log(`  ok    remote check: the bundle runs on arweave.net's lua@5.3a (${config.name} v${config.version})`);
  return config;
}

async function price(bytes, to = "") {
  const r = await fetch(`${ARWEAVE}/price/${bytes}${to ? `/${to}` : ""}`);
  return BigInt((await r.text()).trim());
}

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

// Polls until url answers (and, with build, serves that index.html).
async function waitFor(url, { tries = 24, every = 7_500, build, about = "usually 15 s to 2 min", log }) {
  for (let i = 0; i < tries; i++) {
    const ok = await fetch(url, { signal: AbortSignal.timeout(15_000) })
      .then(async (r) => r.ok && (!build || sha(await r.text()) === build))
      .catch(() => false);
    if (ok) return true;
    if (i === 0) log(`  waiting for ${url} to serve this build (${about})…`);
    await sleep(every);
  }
  return false;
}

// The wallet every signature must come from: the stable link's authority and a
// linked name's holder must agree, and GLEAM_ADDRESS (when set) must be it.
function signerFor({ reference, name, signer }) {
  const need = [reference && ["the stable link", reference.authority, `reference ${reference.id}`], name && [`${name.name}.arweave.net`, name.holder, `${name.kind} ${name.id}`]].filter(Boolean);
  if (need.length === 2 && need[0][1] !== need[1][1])
    throw new Error(
      `the stable link is moved by ${need[0][1]} and ${need[1][0]} by ${need[1][1]}, and one deploy signs with one wallet. Nothing was signed.\n` +
        `  Unlink the name (node tools/pw.mjs name unlink), or start a new stable link from the name's wallet with --new-reference.`,
    );
  for (const [what, wallet, id] of need)
    if (signer && signer !== wallet)
      throw new Error(
        `${what} (${id}) can be moved only by wallet ${wallet}, and GLEAM_ADDRESS is ${signer}. Nothing was signed.\n` +
          `  Switch Gleam to ${wallet} and run again with GLEAM_ADDRESS=${wallet}` +
          (what === "the stable link" ? `, or start a new stable link with --new-reference (the old one stays on its last version).` : "."),
      );
  return signer ?? need[0]?.[1];
}

export async function deploy({ planOnly = false, dry = false, newProcess = false, newReference = false, skipCheck = false, log = console.log } = {}) {
  const app = loadApp();
  const d = loadDeploy();
  if (!skipCheck) check("ship");

  const steps = [];
  let b, processChanged = false, ref = null, name = null;
  if (hasProcess(app)) {
    b = bundle({ name: app.name });
    processChanged = !d.process || d.process.sha !== b.sha;
    if (d.process && processChanged && !newProcess) {
      throw new Error(
        `process code changed since ${d.process.pid} was deployed. Deployed code can't be changed: new code means a new process with empty state, and the old one stays readable at its id forever.\n` +
          `  Deploy the front end against the current process: revert process/ changes, or\n` +
          `  start a new process: node tools/pw.mjs deploy --new-process (plan a migration first: skills/permaweb-process, "Upgrades").`,
      );
    }
    await remoteCheck(b.code, { log });
    if (processChanged) {
      steps.push({ what: `Upload the process code (${b.code.length} bytes) as an L1 transaction`, fee: await price(b.code.length), time: "mined in about 2 min", approvals: 1 });
      steps.push({ what: "Create the process (owner: the signing wallet)", fee: await price(0), time: "mined in about 2 min; reads answer 425 for about 20 min", approvals: 1 });
    }
  }
  if (hasFrontend(app)) {
    if (fs.existsSync(at("og/og.png"))) steps.push({ what: "Publish the share image og/og.png", fee: 0n, time: "about 10 s", approvals: 1 });
    steps.push({ what: "Publish the front end (built for arweave.net) and its manifest", fee: 0n, time: "files in about 10 s; routes in 15 s to 2 min", approvals: siteRounds() });
    ref = newReference ? null : d.reference;
    if (ref) steps.push({ what: "Point the stable link at this version", fee: 0n, time: `accepted in about 10 s; the stable link follows in ${TIMES.move}`, approvals: 1 });
    else steps.push({ what: "Create the stable link (it follows every later deploy)", fee: 0n, time: `accepted in about 10 s; serves in ${TIMES.create}; its short link in ${TIMES.short}`, approvals: 1 });
    if (d.name) {
      name = { ...d.name, ...(await resolveName(d.name.name)) };
      if (name.holder !== d.name.holder) log(`  note: ${name.name} is now held by ${name.holder} (deploy.json says ${d.name.holder}).`);
      // A name can't point at the stable link: arweave.net resolves one reference
      // hop, so a reference aimed at a reference serves the inner item's data.
      const label = `${name.name}.arweave.net`;
      if (name.kind === "carrier") steps.push({ what: `Point ${label} at this version (an L1 transaction to its carrier process)`, fee: (await price(0, name.id)) + 1n, time: "mined in about 2 min", approvals: 1 });
      else steps.push({ what: `Point ${label} at this version`, fee: 0n, time: `accepted in about 10 s; the name follows in ${TIMES.move}`, approvals: 1 });
    }
    if (hasProcess(app) && d.frontend && !processChanged) steps.push({ what: "SetFrontend: point older builds at the stable link", fee: await price(0), time: "optimistic in about 10 s; confirmed in about 20 min", approvals: 1 });
  } else {
    steps.push({ what: "Publish llms.txt (the process's reads and tags)", fee: 0n, time: "about 10 s", approvals: 1 });
  }
  const total = steps.reduce((n, s) => n + s.fee, 0n);
  const approvals = steps.reduce((n, s) => n + s.approvals, 0);
  log(`\nDeploy plan for ${app.name} (${app.shape}):`);
  steps.forEach((s, i) => log(`  ${i + 1}. ${s.what}: ${s.fee ? `about ${ar(s.fee)} AR` : "free"}; ${s.time}`));
  if (ref) log(`  Signed by ${ref.authority} (the stable link's wallet): unlock it in Gleam before deploying.`);
  if (hasFrontend(app) && !d.frontend && creditText(app) && fs.existsSync(at("src/components/Credit.astro")))
    log(`  The landing page carries a small "${creditText(app)}" credit, linking to Gleam Build Factory, in its bottom-right corner: say if you want it changed or removed (node tools/pw.mjs credit off).`);
  log(`  Total: about ${ar(total)} AR, ${approvals} approval${approvals === 1 ? "" : "s"} in Gleam. Everything published is permanent and public.${dry ? " DRY: signs, posts nothing." : ""}`);
  const expect = signerFor({ reference: ref, name, signer: process.env.GLEAM_ADDRESS });
  if (planOnly) return { steps, approvals };

  // What follows the last approval, for the signing page and the "Signing done." marker.
  const share = ref?.short ? (d.name ? `https://${d.name.name}.arweave.net/` : `https://${ref.short}.arweave.net/`) : null;
  const next = !hasFrontend(app)
    ? { page: "The deploy finishes on its own.", log: "Finishing." }
    : share
      ? { page: `Your share link is unchanged: ${share} It shows this version in ${TIMES.move}.`, log: `The share link is unchanged: ${share} Waiting for it to show this version (${TIMES.move}).` }
      : { page: `Your share link appears in ${TIMES.short}.`, log: `Waiting for the share link (${TIMES.short}).` };
  const gleam = await startGleamSession({
    expect,
    open: !process.env.NO_OPEN,
    label: `Deploy ${app.name}`,
    after: next.page,
    total: approvals,
  });
  if (expect) log(`\nEvery approval must come from ${expect}: the signing page refuses any other wallet.`);
  log(`\nSigning page: ${gleam.url}\nOpen it in the browser that has Gleam. This deploy needs ${approvals} approval${approvals === 1 ? "" : "s"} there: keep the page open until it says all are done.`);
  const out = { ...d };
  try {
    if (hasProcess(app) && processChanged) {
      const t0 = { node: ARWEAVE, pid: null, module: null, dev: false };
      const c = client(t0);
      log("\n[process] Sign the code upload.");
      gleam.step = "the process code";
      const mod = await c.upload(b.code, app.name, gleam);
      log(`  module ${mod.id} (${mod.fee} AR)${mod.posted ? "" : " not posted (dry)"}`);
      log("[process] Sign the process.");
      gleam.step = "the new process";
      const proc = await c.spawn(mod.id, app.name, gleam);
      log(`  process ${proc.id} (${proc.fee} AR)`);
      if (d.process) out.history = [...(d.history ?? []), { ...d.process, replacedAt: new Date().toISOString() }];
      out.process = { pid: proc.id, module: mod.id, sha: b.sha, name: app.name, owner: gleam.address, spawnedAt: new Date().toISOString() };
      process.env.PW_PID = proc.id;
      process.env.PW_MODULE = mod.id;
      out.frontend = undefined;
    }
    if (hasFrontend(app)) {
      if (fs.existsSync(at("og/og.png"))) {
        log("\n[front end] Sign the share image.");
        gleam.step = "the share image";
        out.og = { id: await publishFile(gleam, at("og/og.png"), { dry }) };
        process.env.PW_OG_IMAGE_ID = out.og.id;
      } else if (out.og?.id) process.env.PW_OG_IMAGE_ID = out.og.id;
      log("\n[front end] Building for arweave.net…");
      const estimate = steps.find((s) => s.what.startsWith("Publish the front end")).approvals;
      build("arweave");
      gleam.total += siteRounds() - estimate;
      const site = await publishDir(gleam, at("dist"), { fallback: "404.html", dry, log: (m) => log(`[front end] ${m}`) });
      const prev = out.frontend;
      out.frontend = { id: site.id, url: `${ARWEAVE}/${site.id}`, sandbox: `${sandbox(site.id)}/`, files: site.files, stored: site.stored, pid: out.process?.pid ?? null, build: sha(fs.readFileSync(at("dist/index.html"))), at: new Date().toISOString() };
      if (ref) {
        log("\n[front end] Sign the stable link's move to this version.");
        gleam.step = "the stable link's move to this version";
        const timestamp = await nextTimestamp(ref);
        const [item] = await gleam.signItems([moveItem({ referenceId: ref.id, timestamp, value: site.id })]);
        if (!dry) await postItem(item);
        out.reference = { ...ref, target: site.id, timestamp };
      } else {
        log("\n[front end] Sign the stable link (one link that follows every later deploy).");
        gleam.step = "the stable link (one link that follows every later deploy)";
        const timestamp = Date.now();
        const [item] = await gleam.signItems([createItem({ authority: gleam.address, timestamp, value: site.id })]);
        if (!dry) await postItem(item);
        if (d.reference) out.previousReferences = [...(d.previousReferences ?? []), d.reference];
        out.reference = referenceRecord(item.id, { authority: gleam.address, target: site.id, timestamp });
      }
      log(`  stable link ${out.reference.id}${dry ? " not posted (dry)" : ""}`);
      const live = name && (await resolveName(name.name));
      if (live && live.holder !== gleam.address) {
        log(`\n[name] ${name.name}.arweave.net is now held by ${live.holder}, not ${gleam.address}: not moved, nothing signed for it.`);
        gleam.total -= 1;
      } else if (name) {
        const label = `${name.name}.arweave.net`;
        log(`\n[name] Sign ${label}'s move to this version.`);
        gleam.step = `${label}'s move to this version`;
        if (name.kind === "carrier") {
          const tx = await arweave.createTransaction({ target: name.id, quantity: "1" }, "use_wallet");
          tx.addTag("action", "set");
          tx.addTag("reference-value", site.id);
          const signed = await gleam.signTx(tx);
          if (!dry) {
            const r = await arweave.transactions.post(signed);
            if (r.status >= 300) throw new Error(`arweave.net refused ${label}'s move: HTTP ${r.status} ${JSON.stringify(r.data ?? "").slice(0, 200)}`);
          }
          out.name = { name: name.name, kind: name.kind, id: name.id, holder: live.holder, target: site.id, tx: signed.id };
        } else {
          const timestamp = await nextTimestamp({ id: name.id, authority: live.holder, timestamp: d.name.timestamp });
          const [item] = await gleam.signItems([moveItem({ referenceId: name.id, timestamp, value: site.id })]);
          if (!dry) await postItem(item);
          out.name = { name: name.name, kind: name.kind, id: name.id, holder: live.holder, target: site.id, timestamp };
        }
      }
      if (hasProcess(app) && prev && prev.pid === out.process.pid) {
        log("\n[process] Sign SetFrontend, so older builds link to the stable link.");
        gleam.step = "the SetFrontend message (older builds link to the stable link)";
        const t = target("arweave");
        const r = await client(t).send("SetFrontend", { Id: site.id, Reference: out.reference.id }, { gleam });
        log(`  message ${r.id} (${r.fee} AR)`);
      }
    } else {
      const t = target("arweave");
      fs.mkdirSync(at("dist"), { recursive: true });
      fs.writeFileSync(at("dist/llms.txt"), llms(t));
      gleam.step = "llms.txt";
      out.llms = { id: await publishFile(gleam, at("dist/llms.txt"), { dry }) };
    }
  } finally {
    gleam.close();
  }
  if (dry) {
    log("\nDry run: everything was signed and nothing was posted. deploy.json is unchanged.");
    return out;
  }
  saveDeploy(out);
  record({ frontend: out.frontend?.id, process: out.process?.pid });
  log(`\nSigning done. ${next.log}`);
  return links(out, { log, wait: true, shortWait: out.reference && !out.reference.short ? 30 : 0, quiet: true });
}

// Fills in the stable link's short form once its item is in a block, and
// keeps it in deploy.json. With wait, polls up to the given minutes.
export async function short(d = loadDeploy(), { wait = 0, quiet = false, log = console.log } = {}) {
  if (!d.reference || d.reference.short) return d;
  const until = Date.now() + wait * 60_000;
  for (let i = 0; ; i++) {
    const form = await findShort(d.reference);
    if (form) {
      d = { ...d, reference: { ...d.reference, short: form } };
      saveDeploy(d);
      return d;
    }
    if (Date.now() >= until) return d;
    if (i === 0 && !quiet) log(`  Waiting for the short link: it exists once the stable link is in a block (${TIMES.short}). Meanwhile the site works at ${d.reference.sandbox}`);
    await sleep(30_000);
  }
}

export async function links(d = loadDeploy(), { log = console.log, wait = false, shortWait = 0, quiet = false } = {}) {
  const app = loadApp();
  if (wait && d.frontend) {
    await waitFor(d.frontend.sandbox, { build: d.frontend.build, log });
    if (d.reference && !(await waitFor(d.reference.sandbox, { build: d.frontend.build, tries: 40, every: 15_000, about: TIMES.move, log })))
      log(`  The stable link still serves the previous version: it follows in ${TIMES.move}. This version's own link works now.`);
  }
  d = await short(d, { wait: shortWait, quiet, log });
  log(`\n${app.name} is live.`);
  if (d.frontend) {
    const ref = d.reference;
    const share = ref?.short ? `https://${ref.short}.arweave.net/` : ref ? ref.sandbox : d.frontend.sandbox;
    if (d.name) log(`  Name:          https://${d.name.name}.arweave.net/`);
    log(`  Share:         ${share}${ref ? "   (always serves the latest deploy)" : ""}`);
    if (ref && !ref.short) log(`                 The short link isn't ready yet (${TIMES.short} after the first deploy): node tools/pw.mjs links --short waits for it and prints it.`);
    if (ref?.short) log(`  Stable link:   ${ref.sandbox}`);
    if (ref) log(`  This version:  ${d.frontend.sandbox}`);
    log(`  llms.txt:      ${share}llms.txt`);
  }
  if (d.process) {
    const base = readBase({ node: ARWEAVE, pid: d.process.pid, module: d.process.module });
    const age = (Date.now() - Date.parse(d.process.spawnedAt)) / 60_000;
    log(`  Process:       ${d.process.pid}`);
    log(`  Config:        ${base}/read&action=Config/body`);
    log(`  State:         ${base}/json/body`);
    if (age < 25) log(`  The process is ${Math.round(age)} min old: reads answer 425 until it is 10 blocks deep (about 20 min after it was created). Until then the app shows "isn't confirmed yet", and writes wait for the process to be mined (about 2 min).`);
  }
  if (d.llms) log(`  llms.txt:      ${ARWEAVE}/${d.llms.id}`);
  log("  Messages: optimistic in about 10 s, confirmed in about 20 min (sometimes 45). Commit deploy.json.");
  return d;
}
