// Browser client for a lua@5.3a process on arweave.net (arweave-scheduler@1.0).
// Reads use fetch only; send needs arweave-js (loaded on the first write) and a
// wallet. Tool-owned: change it through the core, not per app.
//
//   const ao = createClient({ pid, module, node });
//   await ao.confirmed();                      // { state, slot, ms }
//   await ao.read("Config");                   // a Reads.<Action> query
//   await ao.read("List", {}, { pending });    // the same, with pending messages applied (optimistic)
//   await ao.pending();                        // messages sent but not yet scheduled
//   await ao.preview("Add", tags, from);       // the handler's reply if this were sent now
//   await ao.send("Add", tags, { wallet });    // signs, posts an L1 transaction

const enc = (v) => encodeURIComponent(String(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tagsToParams = (tags) =>
  Object.entries(tags)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `&${enc(k.toLowerCase())}=${enc(v)}`)
    .join("");
const PROTOCOL_TAGS = new Set(["assign-to", "data-protocol", "variant", "type", "action"]);

export class NodeError extends Error {}

export function createClient({ pid, module, node = "https://arweave.net", storage = globalThis.localStorage }) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(pid ?? "")) throw new Error("pid required");
  if (!/^[A-Za-z0-9_-]{43}$/.test(module ?? "")) throw new Error("module required");
  const base = `${pid}~process@1.0/now/~lua@5.3a&module=${module}`;
  const regKey = `aolua:${pid}`;
  const reg = () => {
    try {
      return JSON.parse(storage?.getItem(regKey) ?? "[]");
    } catch {
      return [];
    }
  };
  const saveReg = (list) => storage?.setItem(regKey, JSON.stringify(list));

  // arweave.net is a load-balanced pool: retry transient failures. 425 means
  // the scheduler hasn't indexed the process yet (about 20 min after spawn);
  // retrying won't help.
  async function get(urlPath, { tries = 4, json = true, signal, headers } = {}) {
    let last;
    for (let i = 0; i < tries; i++) {
      try {
        const res = await fetch(`${node}/${urlPath}`, { signal: signal ?? AbortSignal.timeout(15_000), headers });
        const text = await res.text();
        if (res.ok) return json ? JSON.parse(text) : text;
        const detail = text.match(/Error details:\s*([\s\S]*?)<\/pre>/)?.[1] ?? text.slice(0, 200);
        last = new NodeError(
          res.status === 425
            ? "The process isn't confirmed on Arweave yet (about 20 minutes after it is created)."
            : `HTTP ${res.status}: ${detail.replace(/\s+/g, " ").trim()}`,
        );
        last.status = res.status;
        if (res.status === 425 || res.status === 404) break;
      } catch (e) {
        if (signal?.aborted) throw e;
        last = e;
      }
      await sleep(800 * (i + 1));
    }
    throw last;
  }

  async function confirmed(opts) {
    const t = performance.now();
    const state = await get(`${base}/json/body`, opts);
    return { state, slot: state["at-slot"], ms: Math.round(performance.now() - t) };
  }

  const steps = (messages, from) =>
    messages
      .map((m) => `/apply&action=${enc(m.action)}${tagsToParams(m.tags || {})}${(m.from ?? from) ? `&from=${enc(m.from ?? from)}` : ""}`)
      .join("");

  async function read(action, params = {}, { pending = [], ...opts } = {}) {
    return get(`${base}${steps(pending)}/read&action=${enc(action)}${tagsToParams(params)}/body`, opts);
  }

  // The handler's reply if this message ran after every pending one: a
  // rejection shows here in seconds instead of after confirmation.
  async function preview(action, tags, from, { pending = [] } = {}) {
    const state = await get(`${base}${steps([...pending, { action, tags, from }])}/json/body`);
    return state.last ?? {};
  }

  async function currentSlot(opts) {
    return Number((await get(`${pid}~process@1.0/slot/current`, { ...opts, json: false })).trim());
  }

  // txid -> slot for slots [from, to] (at most 100), via the schedule.
  async function scheduled(from, to, opts) {
    const out = new Map();
    if (to < from) return out;
    const raw = await get(
      `${pid}~process@1.0/schedule&from=${from}&to=${to}/assignments?require-codec=json%401.0&accept-bundle=true`,
      // Without these headers the node answers multipart, not JSON.
      { ...opts, tries: 3, headers: { accept: "application/json", "require-codec": "application/json", "accept-bundle": "true" } },
    );
    for (const a of Object.values(raw)) for (const id of Object.keys(a?.body?.commitments ?? {})) out.set(id, Number(a.slot));
    return out;
  }

  async function networkMessages(first = 50) {
    const query = `query($pid: String!, $first: Int!) {
      transactions(first: $first, sort: HEIGHT_DESC, tags: [{ name: "Assign-To", values: [$pid] }]) {
        edges { node { id owner { address } block { height } bundledIn { id } tags { name value } } } } }`;
    const res = await fetch(`${node}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query, variables: { pid, first } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`graphql ${res.status}`);
    const data = await res.json();
    const byId = new Map();
    for (const { node: n } of data.data.transactions.edges) {
      // Bundled data items show up here but are never scheduled: only L1 transactions are.
      if (n.bundledIn) continue;
      const tags = Object.fromEntries(n.tags.map((t) => [t.name, t.value]));
      byId.set(n.id, {
        id: n.id,
        action: tags.Action ?? tags.action,
        tags: Object.fromEntries(Object.entries(tags).filter(([k]) => !PROTOCOL_TAGS.has(k.toLowerCase()))),
        from: n.owner.address,
        height: n.block?.height ?? byId.get(n.id)?.height ?? null,
      });
    }
    return [...byId.values()];
  }

  // Messages not yet in the schedule: this browser's own (localStorage) plus
  // what GraphQL shows (other clients' unmined messages appear there only
  // briefly, so treat those as a hint).
  async function pending(slot) {
    if (slot == null) slot = await currentSlot();
    const [done, remote] = await Promise.all([
      scheduled(Math.max(0, slot - 99), slot).catch(() => new Map()),
      networkMessages().catch(() => []),
    ]);
    const all = new Map(remote.map((m) => [m.id, m]));
    for (const m of reg()) all.set(m.id, { ...all.get(m.id), ...m, local: true });
    saveReg(reg().filter((m) => !done.has(m.id)));
    return [...all.values()]
      .filter((m) => !done.has(m.id))
      .sort((a, b) => (a.height ?? Infinity) - (b.height ?? Infinity) || String(a.sentAt ?? "").localeCompare(String(b.sentAt ?? "")));
  }

  async function state() {
    const conf = await confirmed();
    const list = await pending(conf.slot);
    const optimistic = list.length ? await get(`${base}${steps(list)}/json/body`) : conf.state;
    return { confirmed: conf.state, slot: conf.slot, optimistic, pending: list };
  }

  // A data-free L1 transaction tagged Assign-To=<pid>, signed by the wallet and
  // posted to /tx by this page (never dispatched as a bundled data item: the
  // scheduler only reads L1 transactions). `wallet.dev` is a devnode identity:
  // no signature, posted to the devnode only.
  async function send(action, tags = {}, { wallet }) {
    let id, from, fee;
    if (wallet?.dev) {
      const res = await fetch(`${node}/~dev/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pid, from: wallet.address, action, tags }),
      });
      if (!res.ok) throw new Error(`devnode: ${await res.text()}`);
      ({ id } = await res.json());
      from = wallet.address;
      fee = "0";
    } else {
      if (!wallet) throw new Error("no wallet");
      const { default: Arweave } = await import("arweave");
      const u = new URL(node);
      const arweave = Arweave.init({ host: u.hostname, port: u.port || (u.protocol === "https:" ? 443 : 80), protocol: u.protocol.replace(":", "") });
      const tx = await arweave.createTransaction({ data: new Uint8Array(0) });
      tx.addTag("Assign-To", pid);
      tx.addTag("Data-Protocol", "ao");
      tx.addTag("Variant", "ao.N.1");
      tx.addTag("Type", "Message");
      tx.addTag("Action", action);
      for (const [k, v] of Object.entries(tags)) if (v !== undefined && v !== null) tx.addTag(k, String(v));
      // wallet.sign, not arweave.transactions.sign: the latter calls
      // window.arweaveWallet and may reach a different wallet than the one chosen.
      const signed = await wallet.sign(tx);
      tx.setSignature({ id: signed.id, owner: signed.owner, reward: signed.reward, tags: signed.tags, signature: signed.signature });
      const res = await fetch(`${node}/tx`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(tx) });
      if (res.status !== 200 && res.status !== 208) throw new Error(`post /tx ${res.status}: ${(await res.text()).slice(0, 200)}`);
      id = tx.id;
      fee = tx.reward;
      from = await wallet.getActiveAddress?.().catch(() => undefined);
    }
    saveReg([...reg(), { id, action, tags, from, sentAt: new Date().toISOString() }]);
    return { id, fee, from };
  }

  return { pid, module, node, confirmed, read, preview, currentSlot, scheduled, networkMessages, pending, state, send };
}
