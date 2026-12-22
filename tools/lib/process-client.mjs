// Node client for the app's process: reads (free), and writes signed in the
// Gleam wallet (arweave.net) or as a dev identity (devnode). Port of the
// research client ao-lua.js with every key-file path removed.
//
// Costs and times on arweave.net:
//   module upload  about 0.003 AR (L1 minimum charge), mined in about 2 min
//   spawn          about 0.000034 AR, mined in about 2 min; reads answer 425 until
//                  the process is 10 blocks deep (about 20 min)
//   message        about 0.000034 AR; optimistic in about 10 s, confirmed in about 20 min (up to 45)
import Arweave from "arweave";
import { ADDR } from "./lua-sim.mjs";
import { DEV_IDENTITIES } from "./target.mjs";

const enc = (v) => encodeURIComponent(String(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const params = (tags) =>
  Object.entries(tags)
    .map(([k, v]) => `&${enc(k.toLowerCase())}=${enc(v)}`)
    .join("");

export function client(t) {
  const u = new URL(t.node);
  const arweave = Arweave.init({ host: u.hostname, port: u.port || (u.protocol === "https:" ? 443 : 80), protocol: u.protocol.replace(":", ""), timeout: 60_000 });
  const base = t.pid ? `${t.pid}~process@1.0/now/~lua@5.3a&module=${t.module}` : null;

  async function get(path, { json = true, tries = 5, headers } = {}) {
    let last;
    for (let i = 0; i < tries; i++) {
      try {
        const res = await fetch(`${t.node}/${path.replace(/^\//, "")}`, { headers, signal: AbortSignal.timeout(30_000) });
        const text = await res.text();
        if (res.ok) return json ? JSON.parse(text) : text;
        const detail = text.match(/Error details:\s*([\s\S]*?)<\/pre>/)?.[1] ?? text.slice(0, 200);
        last = Object.assign(new Error(res.status === 425 ? "not indexed yet (HTTP 425): the process or message is under 10 blocks deep, about 20 min" : `HTTP ${res.status}: ${detail.replace(/&gt;/g, ">").replace(/\s+/g, " ").trim()}`), { status: res.status });
        if (res.status === 425) break;
      } catch (e) {
        last = e;
      }
      await sleep(1000 * (i + 1)); // arweave.net is a pool: a retry usually reaches a healthy member
    }
    throw last;
  }

  const steps = (msgs, from) => msgs.map((m) => `/apply&action=${enc(m.action)}${params(m.tags ?? {})}${(m.from ?? from) ? `&from=${enc(m.from ?? from)}` : ""}`).join("");

  async function post(tx, gleam) {
    const signed = await gleam.signTx(tx);
    if (process.env.DRY) return { id: signed.id, fee: arweave.ar.winstonToAr(signed.reward), posted: false, from: gleam.address };
    const res = await arweave.transactions.post(signed);
    if (res.status !== 200 && res.status !== 208) throw new Error(`post /tx ${res.status}: ${JSON.stringify(res.data).slice(0, 200)}`);
    return { id: signed.id, fee: arweave.ar.winstonToAr(signed.reward), posted: true, from: gleam.address };
  }

  return {
    arweave,
    base,
    confirmed: () => get(`${base}/json/body`),
    read: (action, q = {}, { pending = [] } = {}) => get(`${base}${steps(pending)}/read&action=${enc(action)}${params(q)}/body`),
    preview: async (action, tags, from, { pending = [] } = {}) => (await get(`${base}${steps([...pending, { action, tags, from }])}/json/body`)).last,
    slot: async () => Number((await get(`${t.pid}~process@1.0/slot/current`, { json: false, tries: 3 })).trim()),
    info: () => get("info"),
    txStatus: async (id) => {
      const res = await fetch(`${t.node}/tx/${id}/status`);
      if (res.status === 202) return { state: "mempool" };
      if (res.status === 404) return { state: "unknown" };
      const s = await res.json();
      return { state: "mined", height: s.block_height, confirmations: s.number_of_confirmations };
    },

    // Writes. On the devnode, `as` names a dev identity (alice, bob, carol, owner).
    async send(action, tags = {}, { gleam, as = "alice" } = {}) {
      if (t.dev) {
        const from = DEV_IDENTITIES[as] ?? as;
        const res = await fetch(`${t.node}/~dev/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from, action, tags }) });
        if (!res.ok) throw new Error(await res.text());
        return { ...(await res.json()), from, fee: "0", posted: true };
      }
      const tx = await arweave.createTransaction({ data: new Uint8Array(0) }, "use_wallet");
      // Assign-To, never the native target: a target that never held AR costs a new-wallet fee (about 0.21 AR).
      for (const [k, v] of Object.entries({ "Assign-To": t.pid, "Data-Protocol": "ao", Variant: "ao.N.1", Type: "Message", Action: action, ...tags })) tx.addTag(k, String(v));
      return post(tx, gleam);
    },
    // The process's code as its own L1 transaction: the process names it by id.
    // Never embed code in the process transaction: arweave-scheduler stores it
    // header-only, and a node recomputing the process finds no code.
    async upload(code, name, gleam) {
      const tx = await arweave.createTransaction({ data: code }, "use_wallet");
      tx.addTag("Content-Type", "application/lua");
      tx.addTag("Type", "Module");
      tx.addTag("Name", name);
      return post(tx, gleam);
    },
    async spawn(module, name, gleam) {
      const tx = await arweave.createTransaction({ data: new Uint8Array(0) }, "use_wallet");
      for (const [k, v] of Object.entries({
        device: "process@1.0", "scheduler-device": "arweave-scheduler@1.0", "execution-device": "lua@5.3a", module,
        "Data-Protocol": "ao", Variant: "ao.N.1", Type: "Process", Name: name,
      })) tx.addTag(k, v);
      return post(tx, gleam);
    },
    async waitMined(id, { every = 20_000, timeout = 30 * 60_000, log = () => {} } = {}) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const s = await this.txStatus(id).catch(() => ({ state: "unknown" }));
        if (s.state === "mined") return s;
        log(s.state);
        await sleep(every);
      }
      throw new Error(`${id} not mined after ${timeout / 60_000} min`);
    },
  };
}

export { ADDR };
