// Runs the bundled process locally, with the node's behaviour reproduced
// where it shapes app code:
//   - L1 tags arrive lowercased; the sender comes from ao.get("committers", body)
//   - state table keys are lowercased between slots (values keep their case)
//   - about 2 KB of tags per message
//   - math.random, os.time/clock/date are sandboxed; no io or module loading
//   - messages in one block run in an arbitrary order (block(…, { shuffle }))
// The engine is Lua 5.4 (wasmoon); the node runs 5.3 (luerl). The bundler
// rejects 5.4-only syntax, and `pw remote-check` runs the bundle on the node.
//
//   import { createSim, ADDR } from "../../tools/lib/lua-sim.mjs";
//   const sim = await createSim();                 // spawns, owner = ADDR.owner
//   const r = await sim.send(ADDR.alice, "GuestbookAdd", { Text: "hi" });
//   await sim.read("GuestbookList", { limit: 10 });
//   await sim.preview(ADDR.bob, "GuestbookAdd", { Text: "x" });   // not stored
//   await sim.block([[ADDR.alice, "Vote", { Choice: "a" }], [ADDR.bob, "Vote", { Choice: "b" }]]);
//   await sim.commutes(msgs, (s) => s.read("Results"));          // every order, same projection?
import { LuaFactory } from "wasmoon";
import { bundle as makeBundle } from "./bundle.mjs";

// Mixed-case 43-character addresses, so maps keyed by a raw address show the
// node's key lowercasing in tests.
export const ADDR = {
  owner: "OwNeR0wnerOWNER0wnerOWNER0wnerOWNER0wnerOWn",
  alice: "AlIcE1aliceALICE1aliceALICE1aliceALICE1aliA",
  bob: "BoB2bobBOB2bobBOB2bobBOB2bobBOB2bobBOB2bobB",
  carol: "CaRoL3carolCAROL3carolCAROL3carolCAROL3caro",
};
export const PID = "DevProcess000000000000000000000000000000000";
export const TAG_LIMIT = 2048;

const lit = (v) => {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `[${lit(k)}]=${lit(x)}`).join(",")}}`;
  const bytes = Buffer.from(String(v), "utf8");
  let s = '"';
  for (const b of bytes) s += b >= 32 && b < 127 && b !== 34 && b !== 92 ? String.fromCharCode(b) : `\\${String(b).padStart(3, "0")}`;
  return s + '"';
};

const HOST = `
local sandboxed = function(name) return function() error(name .. " is sandboxed on the node", 2) end end
math.random = sandboxed("math.random")
math.randomseed = sandboxed("math.randomseed")
os.time, os.clock, os.date = sandboxed("os.time"), sandboxed("os.clock"), sandboxed("os.date")
os.execute, os.exit, os.getenv, os.remove, os.rename, os.tmpname = nil, nil, nil, nil, nil, nil
io, loadfile, dofile = nil, nil, nil
ao = { get = function(k, body)
  if k == "committers" then return body and body.__from and { body.__from } or nil end
  return body and body[k]
end }
local function copy(t, lower)
  if type(t) ~= "table" then return t end
  local out = {}
  for k, v in pairs(t) do out[(lower and type(k) == "string") and string.lower(k) or k] = copy(v, lower) end
  return out
end
__base, __snaps = {}, {}
function __compute(slot, height, body)
  __base = copy(compute(__base, { slot = slot, ["block-height"] = height, body = body }), true)
  return Encode({ last = __base.meta.last or {}, err = __base.meta["last-error"] or false })
end
local function speculate(steps)
  local b = copy(__base)
  for _, s in ipairs(steps) do b = apply(b, s) end
  return b
end
function __preview(steps) return Encode(speculate(steps).meta.last or {}) end
function __read(steps, q) return read(speculate(steps), q).body end
function __view(steps) return json(speculate(steps)).body end
function __snap(id) __snaps[id] = copy(__base) end
function __restore(id) __base = copy(__snaps[id]) end
`;

const PROTOCOL = { "Data-Protocol": "ao", Variant: "ao.N.1", Type: "Message" };

export function tagBytes(tags) {
  return Object.entries({ ...PROTOCOL, "Assign-To": PID, ...tags }).reduce((n, [k, v]) => n + Buffer.byteLength(k) + Buffer.byteLength(String(v)), 0);
}

// The message body compute sees: tag names lowercased, values as strings.
function body(from, action, tags) {
  const all = { ...PROTOCOL, "Assign-To": PID, Action: action, ...tags };
  const n = tagBytes({ Action: action, ...tags });
  if (n > TAG_LIMIT) throw new Error(`${action}: ${n} bytes of tags; an L1 message carries about ${TAG_LIMIT}. Put large content in its own upload and send its id.`);
  const out = { __from: from };
  for (const [k, v] of Object.entries(all)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "object") throw new Error(`${action}: tag ${k} must be a string, not an object`);
    out[k.toLowerCase()] = String(v);
  }
  return out;
}

// URL params as the client sends them to …/apply: lowercased names, string values.
const params = (from, action, tags) => {
  const out = { action };
  for (const [k, v] of Object.entries(tags ?? {})) if (v !== undefined && v !== null) out[k.toLowerCase()] = String(v);
  if (from) out.from = from;
  return out;
};

const permutations = (n) => {
  if (n <= 1) return [[0]];
  const out = [];
  for (const p of permutations(n - 1)) for (let i = 0; i <= p.length; i++) out.push([...p.slice(0, i), n - 1, ...p.slice(i)]);
  return out;
};

export async function createSim({ code, owner = ADDR.owner, height = 2_060_000, spawn = true, seed = 1 } = {}) {
  const b = code ? { code, locate: (m) => m, problems: [] } : makeBundle();
  if (b.problems.length) throw new Error(`process has problems:\n  ${b.problems.join("\n  ")}`);
  const lua = await new LuaFactory().createEngine();
  // Each call compiles through Lua's own load() behind one function handle:
  // wasmoon's repeated doString corrupts its heap after a few dozen calls.
  await lua.doString(`function __run(src) return assert(load(src))() end`);
  const exec = lua.global.get("__run");
  const run = async (src) => {
    try {
      return exec(src);
    } catch (e) {
      throw new Error(b.locate(e.message ?? e));
    }
  };
  await run(HOST);
  await run(b.code);
  let rand = seed >>> 0;
  const random = () => ((rand = (rand * 1664525 + 1013904223) >>> 0) / 2 ** 32);

  const sim = {
    slot: 0,
    height,
    log: [],
    close: () => lua.global.close(),
    async spawn(by = owner) {
      if (sim.slot !== 0) throw new Error("already spawned");
      await run(`return __compute(0, ${sim.height}, ${lit({ __from: by, type: "Process" })})`);
      sim.slot = 1;
    },
    // Messages mined in one block; the node orders them by position in the
    // block, which is unrelated to send order. order: array of indices or "shuffle".
    async block(msgs, { order } = {}) {
      let idx = msgs.map((_, i) => i);
      if (order === "shuffle") idx = idx.map((i) => [random(), i]).sort((a, c) => a[0] - c[0]).map(([, i]) => i);
      else if (Array.isArray(order)) idx = order;
      const replies = new Array(msgs.length);
      for (const i of idx) {
        const [from, action, tags = {}] = msgs[i];
        const r = JSON.parse(await run(`return __compute(${sim.slot}, ${sim.height}, ${lit(body(from, action, tags))})`));
        if (r.err) throw new Error(`compute failed at slot ${sim.slot}: ${b.locate(r.err)}`);
        sim.log.push({ slot: sim.slot, height: sim.height, from, action, tags, reply: r.last });
        sim.slot++;
        replies[i] = r.last;
      }
      sim.height++;
      return replies;
    },
    async send(from, action, tags = {}) {
      return (await sim.block([[from, action, tags]]))[0];
    },
    // pending: [[from, action, tags], …] applied first, as optimistic reads do.
    async preview(from, action, tags = {}, { pending = [] } = {}) {
      return JSON.parse(await run(`return __preview({${[...pending, [from, action, tags]].map(([f, a, t]) => lit(params(f, a, t))).join(",")}})`));
    },
    async read(action, query = {}, { pending = [] } = {}) {
      return JSON.parse(await run(`return __read({${pending.map(([f, a, t]) => lit(params(f, a, t))).join(",")}}, ${lit(params(null, action, query))})`));
    },
    async state({ pending = [] } = {}) {
      return JSON.parse(await run(`return __view({${pending.map(([f, a, t]) => lit(params(f, a, t))).join(",")}})`));
    },
    mine(n = 1) {
      sim.height += n;
    },
    async snapshot(id = "s") {
      await run(`__snap(${lit(id)})`);
      return { id, slot: sim.slot, height: sim.height, log: sim.log.length };
    },
    async restore(snap) {
      await run(`__restore(${lit(snap.id)})`);
      Object.assign(sim, { slot: snap.slot, height: snap.height });
      sim.log.length = snap.log;
    },
    // Runs `msgs` as one block in every order (a sample of 60 beyond 5
    // messages) and compares project(sim) after each. Same-block order on the
    // node is arbitrary, so a projection that differs is an ordering bug.
    async commutes(msgs, project = (s) => s.state().then((v) => v.app)) {
      const snap = await sim.snapshot("__commutes");
      let orders = permutations(msgs.length);
      if (orders.length > 60) orders = orders.map((o) => [random(), o]).sort((a, c) => a[0] - c[0]).slice(0, 60).map(([, o]) => o);
      const results = [];
      for (const order of orders) {
        await sim.restore(snap);
        await sim.block(msgs, { order });
        results.push({ order, value: JSON.stringify(await project(sim)) });
      }
      await sim.restore(snap);
      const first = results[0].value;
      const differ = results.filter((r) => r.value !== first);
      return { ok: differ.length === 0, orders: results.length, differ: differ.map((r) => ({ order: r.order, value: JSON.parse(r.value) })), first: JSON.parse(first) };
    },
  };
  if (spawn) await sim.spawn(owner);
  return sim;
}
