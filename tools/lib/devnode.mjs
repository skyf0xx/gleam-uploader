// devnode: a local stand-in for arweave.net, for `pnpm dev`. It serves the
// HTTP shapes the browser client uses (process reads, /apply previews, the
// schedule, /graphql pending, POST /tx, /tx/<id>/status, /info, /price,
// /wallet/<a>/balance) and simulates the chain: a mempool, blocks, a
// confirmation depth, and slots assigned in an arbitrary order within a block.
// The process runs in the simulator (lua-sim.mjs), so the node's key
// lowercasing and tag rules apply. Messages cost nothing and need no signature:
// dev identities post to /~dev/send; a real wallet's signed transaction posted
// to /tx is accepted without verifying the signature and never leaves this machine.
//
// Modes: instant (mined and confirmed at once), quick (a block every 3 s,
// depth 2), realistic (a block every 2 min, depth 10, as on arweave.net).
// Editing process/*.lua rebuilds the process and replays every confirmed
// message, so state survives code changes. The chain persists in .pw/devnode.json.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { bundle } from "./bundle.mjs";
import { createSim, PID } from "./lua-sim.mjs";
import { at, readJson, writeJson } from "./paths.mjs";
import { DEV_IDENTITIES, DEV_MODULE, DEV_PORT } from "./target.mjs";

const MODES = { instant: { every: 0, depth: 0 }, quick: { every: 3000, depth: 2 }, realistic: { every: 120_000, depth: 10 } };
const STORE = at(".pw/devnode.json");
const b64url = (buf) => Buffer.from(buf).toString("base64url");
const newId = () => b64url(crypto.randomBytes(32));
const fromB64 = (s) => Buffer.from(s, "base64url").toString("utf8");

export async function startDevnode({ port = DEV_PORT, mode = "quick", log = console.log } = {}) {
  const saved = readJson(STORE, null);
  const chain = {
    mode: saved?.mode ?? mode,
    height: saved?.height ?? 2_060_000,
    mempool: saved?.mempool ?? [], // { id, from, action, tags, sentAt }
    blocks: saved?.blocks ?? [], // { height, msgs: [ids in block order] }
    msgs: saved?.msgs ?? {}, // id -> message (+ height, slot)
    scheduled: saved?.scheduled ?? [], // ids in slot order (slot = index + 1)
    spawnHeight: saved?.spawnHeight ?? 2_060_000,
  };
  const save = () => writeJson(STORE, chain);
  let sim, sha;

  async function load() {
    const b = bundle();
    if (b.problems.length) throw new Error(b.problems.join("\n"));
    const next = await createSim({ code: b.code, height: chain.spawnHeight });
    next.locate = b.locate;
    for (const id of chain.scheduled) {
      const m = chain.msgs[id];
      next.height = m.height;
      await next.send(m.from, m.action, m.tags);
    }
    sim?.close();
    sim = next;
    sha = b.sha;
  }
  await load();

  const depth = () => MODES[chain.mode].depth;
  // Messages whose block is `depth` deep get slots, in block order.
  async function schedule() {
    for (const blk of chain.blocks) {
      if (chain.height - blk.height < depth()) continue;
      for (const id of blk.msgs) {
        const m = chain.msgs[id];
        if (m.slot) continue;
        sim.height = blk.height;
        await sim.send(m.from, m.action, m.tags);
        m.slot = sim.slot - 1;
        chain.scheduled.push(id);
      }
    }
    chain.blocks = chain.blocks.filter((b) => b.msgs.some((id) => !chain.msgs[id].slot));
  }
  async function mine() {
    chain.height++;
    if (chain.mempool.length) {
      // Same-block order is arbitrary on Arweave: shuffle it here too.
      const ids = chain.mempool.map((m) => m.id).sort(() => Math.random() - 0.5);
      for (const id of ids) chain.msgs[id].height = chain.height;
      chain.blocks.push({ height: chain.height, msgs: ids });
      chain.mempool = [];
    }
    await schedule();
    save();
  }
  async function submit(m) {
    chain.msgs[m.id] = m;
    chain.mempool.push(m);
    log(`devnode: ${m.action} from ${m.from.slice(0, 5)}… (${m.id.slice(0, 8)})`);
    if (chain.mode === "instant") await mine();
    else save();
  }

  let timer;
  const pace = () => {
    clearInterval(timer);
    const every = MODES[chain.mode].every;
    if (every) timer = setInterval(() => mine().catch((e) => log(`devnode: ${e.message}`)), every);
  };
  pace();

  const pending = () => Object.values(chain.msgs).filter((m) => !m.slot);
  const summary = () => ({ mode: chain.mode, height: chain.height, slot: chain.scheduled.length, depth: depth(), mempool: chain.mempool.length, unconfirmed: pending().length, process: PID, bundle: sha });

  // The process path, as HyperBEAM resolves it: <pid>~process@1.0/now/~lua…/apply&…/…/(json/body | read&…/body)
  async function resolve(segs) {
    const steps = [];
    let i = 0;
    const head = segs[i++];
    if (head === `${PID}~process@1.0`) {
      const what = segs[i++];
      if (what === "slot" && segs[i] === "current") return { text: String(chain.scheduled.length) };
      if (what?.startsWith("schedule")) {
        const q = new URLSearchParams(what.slice("schedule".length).replace(/^&/, ""));
        const from = Number(q.get("from") ?? 0), to = Number(q.get("to") ?? chain.scheduled.length);
        const out = {};
        for (let s = Math.max(1, from); s <= Math.min(to, chain.scheduled.length); s++) {
          const m = chain.msgs[chain.scheduled[s - 1]];
          out[s] = { slot: s, "block-height": m.height, body: { commitments: { [m.id]: {} } } };
        }
        return { json: out };
      }
      if (what !== "now") return { status: 404, text: "devnode: unsupported process path" };
      i++; // ~lua@5.3a&module=…
    } else if (head?.startsWith("~lua@5.3a")) {
      return { status: 400, text: "devnode: fresh ~lua@5.3a state is not simulated; use the process path" };
    } else return null;
    for (; i < segs.length; i++) {
      const seg = segs[i];
      if (seg.startsWith("apply&")) {
        const q = Object.fromEntries(new URLSearchParams(seg.slice(6)));
        const { action, from, ...tags } = q;
        steps.push([from ?? null, action, tags]);
      } else if (seg === "json" && segs[i + 1] === "body") {
        return { json: await sim.state({ pending: steps }) };
      } else if (seg.startsWith("read&") && segs[i + 1] === "body") {
        const { action, ...params } = Object.fromEntries(new URLSearchParams(seg.slice(5)));
        return { json: await sim.read(action, params, { pending: steps }) };
      } else return { status: 404, text: `devnode: unsupported segment ${seg}` };
    }
    return { status: 404, text: "devnode: path must end in /json/body or /read&action=…/body" };
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://x");
    const send = (status, body, type = "application/json") => {
      res.writeHead(status, { "content-type": type, "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET, POST, OPTIONS" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return send(204, "");
    let body = "";
    for await (const c of req) body += c;
    const json = () => (body ? JSON.parse(body) : {});
    const p = url.pathname;

    if (p === "/~dev/identities") return send(200, DEV_IDENTITIES);
    if (p === "/~dev/chain") return send(200, summary());
    if (p === "/~dev/mine") return await mine(), send(200, summary());
    if (p === "/~dev/mode") {
      const m = json().mode;
      if (!MODES[m]) return send(400, `mode: ${Object.keys(MODES).join(", ")}`, "text/plain");
      chain.mode = m;
      pace();
      await schedule();
      save();
      return send(200, summary());
    }
    if (p === "/~dev/reset") {
      Object.assign(chain, { mempool: [], blocks: [], msgs: {}, scheduled: [] });
      await load();
      save();
      return send(200, summary());
    }
    if (p === "/~dev/send") {
      const { from, action, tags = {} } = json();
      if (!/^[A-Za-z0-9_-]{43}$/.test(from ?? "") || !action) return send(400, "from (43 chars) and action required", "text/plain");
      const m = { id: newId(), from, action, tags, sentAt: new Date().toISOString() };
      await submit(m);
      return send(200, { id: m.id });
    }
    if (p === "/tx" && req.method === "POST") {
      const tx = json();
      const tags = Object.fromEntries((tx.tags ?? []).map((t) => [fromB64(t.name), fromB64(t.value)]));
      if (tags["Assign-To"] !== PID) return send(400, `devnode only takes messages to ${PID}`, "text/plain");
      const from = b64url(crypto.createHash("sha256").update(Buffer.from(tx.owner, "base64url")).digest());
      const { "Assign-To": _a, "Data-Protocol": _d, Variant: _v, Type: _t, Action: action, ...rest } = tags;
      await submit({ id: tx.id, from, action, tags: rest, sentAt: new Date().toISOString() });
      return send(200, "OK", "text/plain");
    }
    let m;
    if ((m = p.match(/^\/tx\/([\w-]{43})\/status$/))) {
      const msg = chain.msgs[m[1]];
      if (!msg) return send(404, "Not Found", "text/plain");
      if (!msg.height) return send(202, "Pending", "text/plain");
      return send(200, { block_height: msg.height, number_of_confirmations: chain.height - msg.height + 1 });
    }
    if (p === "/info") return send(200, { network: "devnode", height: chain.height, "pw-confirmation-depth": Math.max(1, depth()) });
    if (p.startsWith("/price/")) return send(200, "34000000", "text/plain");
    if (/^\/wallet\/[\w-]{43}\/balance$/.test(p)) return send(200, "1000000000000", "text/plain");
    if (p === "/graphql") {
      const edges = pending().map((x) => ({
        node: {
          id: x.id,
          owner: { address: x.from },
          block: x.height ? { height: x.height } : null,
          bundledIn: null,
          tags: [["Assign-To", PID], ["Action", x.action], ...Object.entries(x.tags)].map(([name, value]) => ({ name, value: String(value) })),
        },
      }));
      return send(200, { data: { transactions: { edges } } });
    }
    const out = await resolve(p.slice(1).split("/").map(decodeURIComponent));
    if (!out) return send(404, `devnode: no route for ${p}`, "text/plain");
    if (out.json !== undefined) return send(out.status ?? 200, out.json);
    return send(out.status ?? 200, out.text, "text/plain");
  }

  const server = http.createServer((req, res) =>
    handle(req, res).catch((e) => {
      res.writeHead(500, { "content-type": "text/plain", "access-control-allow-origin": "*" });
      res.end(`devnode: ${sim?.locate?.(e.message) ?? e.message}`);
    }),
  );
  await new Promise((r, j) => server.once("error", j).listen(port, "127.0.0.1", r));

  // Hot reload: rebuild and replay when process code changes.
  let reloading;
  const watcher = fs.watch(at("process"), { recursive: true }, (_, file) => {
    if (!file?.endsWith(".lua")) return;
    clearTimeout(reloading);
    reloading = setTimeout(async () => {
      try {
        await load();
        log(`devnode: reloaded process (${file}); replayed ${chain.scheduled.length} message(s)`);
      } catch (e) {
        log(`devnode: process not reloaded: ${e.message}`);
      }
    }, 150);
  });

  log(`devnode: http://127.0.0.1:${port} · process ${PID} · module ${DEV_MODULE} · mode ${chain.mode} · ${chain.scheduled.length} confirmed message(s)`);
  return {
    url: `http://127.0.0.1:${port}`,
    summary,
    mine,
    close: () => {
      clearInterval(timer);
      watcher.close();
      server.close();
      sim?.close();
    },
  };
}
