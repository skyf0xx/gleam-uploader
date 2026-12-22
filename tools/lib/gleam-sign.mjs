// Sign CLI operations with the Gleam wallet, so no key file is needed.
//
// The CLI builds unsigned transactions (or ANS-104 data items), serves them on
// http://127.0.0.1:<port>/<token>/, and waits. You open that page in the browser
// that has Gleam, check what you are signing, and press "Sign". The page signs
// with window.gleam and posts the result back; the CLI verifies it and carries
// on (posts it, uploads it, ...). The page only ever shows what it is asked to
// sign; the key never leaves the wallet.
//
//   import { startGleamSession } from "./gleam-sign.mjs";
//   const gleam = await startGleamSession({ expect: "<address>", total: 2 });   // prints the URL
//   gleam.step = "the share image";                                   // names the next round
//   const signedTx = await gleam.signTx(unsignedTx);                  // L1 transaction
//   const items = await gleam.signItems([{ data, tags }, ...]);       // ANS-104, one click
//   gleam.close();
//
// `total` is how many rounds the page counts down ("Approval 2 of 3"); after the
// last one the page tells the user it can be closed. Set `gleam.total` again if
// the count changes mid-session.
//
// Unsigned L1 transactions are made with `arweave.createTransaction(attrs, "use_wallet")`
// so that Gleam fills in the owner.
//
// Safety: the server binds to 127.0.0.1, the URL carries a random token, the Host
// header must be loopback (DNS rebinding), and every result is checked against
// the request (same tags, data, target and quantity; valid signature) before use.

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import Arweave from "arweave";
import { DataItem } from "@dha-team/arbundles";

const require = createRequire(import.meta.url);
const arweave = Arweave.init({});
const b64 = (u8) => Buffer.from(u8).toString("base64");

const PAGE = fs.readFileSync(new URL("./gleam-sign.html", import.meta.url), "utf8");
const ARWEAVE_JS = () => fs.readFileSync(require.resolve("arweave/bundles/web.bundle.min.js"));

export async function startGleamSession({ expect, label = "Sign with Gleam", after = "The rest finishes on its own.", total = null, open = false, timeoutMs = 15 * 60_000 } = {}) {
  const token = crypto.randomBytes(16).toString("hex");
  let round = null; // { id, k, step, jobs, resolve, reject }
  let nextId = 1;
  let signed = 0;
  let failed = null;
  let step = null;
  let address = null;
  let port;

  const hostOk = (h) => h === `127.0.0.1:${port}` || h === `localhost:${port}`;

  const server = http.createServer(async (req, res) => {
    try {
      if (!hostOk(req.headers.host)) return res.writeHead(403).end();
      const url = new URL(req.url, "http://x");
      const prefix = `/${token}`;
      if (!url.pathname.startsWith(prefix)) return res.writeHead(404).end();
      const sub = url.pathname.slice(prefix.length) || "/";
      res.setHeader("cache-control", "no-store");
      if (req.method === "GET" && sub === "/") {
        res.setHeader("content-type", "text/html; charset=utf-8");
        return res.end(PAGE.replaceAll("__LABEL__", label).replace("__EXPECT__", expect ?? "").replace("__AFTER__", after));
      }
      if (req.method === "GET" && sub === "/arweave.js") {
        res.setHeader("content-type", "text/javascript");
        return res.end(ARWEAVE_JS());
      }
      if (req.method === "GET" && sub === "/round") {
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify(round ? { id: round.id, k: round.k, step: round.step, total, signed, jobs: round.jobs.map((j) => j.wire) } : { id: null, total, signed, error: failed }));
      }
      if (req.method === "POST" && (sub === "/result" || sub === "/error")) {
        let body = "";
        for await (const chunk of req) body += chunk;
        const msg = JSON.parse(body);
        if (!round || msg.id !== round.id) return res.writeHead(409).end("stale round");
        const r = round;
        if (sub === "/error") {
          round = null;
          failed = msg.message;
          r.reject(new Error(`Gleam: ${msg.message}`));
          return res.writeHead(204).end();
        }
        try {
          if (expect && msg.address !== expect) throw new Error(`signed by ${msg.address}, expected ${expect}`);
          const out = await Promise.all(r.jobs.map((j, i) => j.check(msg.results[i], msg.address)));
          address = msg.address;
          signed = r.k;
          round = null;
          r.resolve(out);
          return res.writeHead(204).end();
        } catch (e) {
          // Leave the round open so the page can retry; tell the page why.
          res.writeHead(422, { "content-type": "text/plain" });
          return res.end(e.message);
        }
      }
      res.writeHead(404).end();
    } catch (e) {
      res.writeHead(500).end(String(e.message));
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
  const url = `http://127.0.0.1:${port}/${token}/`;
  console.error(`Sign with Gleam: open ${url}`);
  if (open) (await import("node:child_process")).spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore" }).unref();

  function run(jobs, what) {
    if (round) throw new Error("a signing round is already open");
    const k = signed + 1;
    const of = total ? ` of ${total}` : "";
    console.error(`Approval ${k}${of}: waiting for you to sign ${step ?? what} (${what}) in the page: ${url}`);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        round = null;
        failed = `nobody approved it within ${Math.round(timeoutMs / 60_000)} minutes`;
        reject(new Error("timed out waiting for Gleam"));
      }, timeoutMs);
      round = {
        id: nextId++,
        k,
        step,
        jobs,
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      };
    });
  }

  return {
    url,
    get address() {
      return address;
    },
    get total() {
      return total;
    },
    set total(n) {
      total = n;
    },
    set step(s) {
      step = s;
    },

    // Sign unsigned L1 transactions in one round (one click). Returns signed
    // arweave-js Transactions, in order.
    async signTxs(txs) {
      const jobs = txs.map((tx) => ({
        wire: { kind: "tx", tx: tx.toJSON() },
        check: async (signed) => {
          const out = arweave.transactions.fromRaw(signed);
          if (!(await arweave.transactions.verify(out))) throw new Error("signature does not verify");
          const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
          if (out.data_root !== tx.data_root || out.target !== tx.target || out.quantity !== tx.quantity || out.data_size !== tx.data_size || !same(out.tags, tx.tags))
            throw new Error("the wallet returned a different transaction than was requested");
          return out;
        },
      }));
      return run(jobs, txs.length === 1 ? "1 transaction" : `${txs.length} transactions`);
    },
    async signTx(tx) {
      return (await this.signTxs([tx]))[0];
    },

    // Sign ANS-104 data items in one round. items: [{ data: Uint8Array, tags: [{name, value}], target?, anchor? }].
    // Returns arbundles DataItems (call .getRaw() to upload, .id for the id).
    async signItems(items) {
      const jobs = items.map((it) => ({
        wire: { kind: "item", data: b64(it.data), tags: it.tags, target: it.target, anchor: it.anchor },
        check: async (rawB64) => {
          const item = new DataItem(Buffer.from(rawB64, "base64"));
          if (!(await DataItem.verify(item.getRaw()))) throw new Error("data item signature does not verify");
          if (!Buffer.from(item.rawData).equals(Buffer.from(it.data))) throw new Error("the wallet changed the data");
          const got = JSON.stringify(item.tags.map((t) => [t.name, t.value]));
          if (got !== JSON.stringify(it.tags.map((t) => [t.name, t.value]))) throw new Error("the wallet changed the tags");
          return item;
        },
      }));
      return run(jobs, `${items.length} data item${items.length === 1 ? "" : "s"}`);
    },

    close: () => server.close(),
  };
}
