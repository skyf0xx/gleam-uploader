---
name: permaweb-process
description: Use on the permaweb-os-app core when writing or reviewing the app's Lua process (`process/app.lua`, `process/features/*.lua`) or its simulator tests. Covers the runtime (handlers, reads, the context), the rules arweave.net's node enforces that plain Lua tests miss, the back-end patterns, and how to test in the local simulator. Read before any `process` layer, and before `shell` on a backend or full app.
---

# Permaweb process

One app is one `lua@5.3a` process on arweave.net's `arweave-scheduler@1.0`.
The node runs it in luerl (Lua 5.3). Arweave L1 orders the messages;
any node can recompute the state, and reads are free over HTTP.

## The runtime

`node tools/pw.mjs bundle` concatenates, in order: `tools/lua/prelude.lua`,
`process/app.lua`, each `process/features/<name>.lua` (sorted, each in its
own `do … end` block, so a `local` stays in its file), then
`tools/lua/runtime.lua`. The bundle is the module uploaded on deploy.

```lua
--- One line saying what it does, for llms.txt and the docs.
--- @tags Text (1-280 characters), Nonce? (a resend with the same Nonce is ignored)
Handlers.EntriesAdd = function(app, msg, ctx) ... return { id = id } end

--- One line saying what it returns.
--- @params after? (an id), limit? (1-50)
Reads.EntriesList = function(app, req) ... return { items = …, next = … } end
```

- **Handlers** are writes, one per message, keyed by the `Action` tag.
  `msg` holds the tags with **lowercased names** (`msg.text`, `msg.nonce`);
  values keep their case. The reply goes to the sender's view and the
  optimistic read.
- **Reads** are free queries: `req` holds the URL params (lowercased).
  They must not change `app`.
- **`ctx`**: `from` (the verified sender; in a preview, self-reported),
  `slot` (a number; `"pending"` in a preview), `height` (block height),
  `preview` (true in an optimistic run), `action`, `send(msg)` (records an
  outgoing message in the outbox; nothing delivers it today).
- **`app`** is the persistent state. `Setup(function(app) … end)` sets a
  feature's defaults; it runs before every message, so write it as
  `app.x = app.x or {…}`. Keep each feature's state under `app.<feature>`.
- **`App.limits.<feature>`** holds the limits the handlers check;
  `Reads.Config` returns them, and the front end validates against them.
- **Prelude helpers**: `key(s)` (lowercase a map key), `reject(app, ctx,
  why)` (record in the rejection ring, return `{ error = why }`),
  `once(app, ctx, nonce)` (idempotency), `text`, `int`, `txid` (validate
  a tag; return the value or `nil, reason`), `owner_only(app, ctx)`,
  `page(ids, get, after, limit, max)`.
- **What the runtime does for you**: `app.owner` is the process's signer
  (slot 0). An unknown action, a handler error or a write while paused
  becomes a recorded rejection, never an uncaught error.
  `Reads.Rejected` returns the ring. `Open[Action] = true` lets an action
  through while paused.

Every handler and read carries a `---` doc line and `@tags` or `@params`
(`none` when it takes nothing): `check process` fails without them, and
`llms.txt` is generated from them.

## What the node enforces

Plain Lua tests miss these; the simulator models them.

| Rule | Do this |
|---|---|
| **State keys are lowercased** when stored; values keep their case | Key maps by `key(addr)`; keep the original inside the value (`{ by = ctx.from }`). Never return a map keyed by address and expect the case back. |
| **Same-block order is arbitrary** (by position in the block, not send order) | Make handlers commutative (sets, max, per-sender keys), or detect conflicts with versions. Test with `sim.commutes`. |
| **One uncaught error blocks the process for good** | The runtime wraps handlers in `pcall`; still validate every tag and return `reject(...)`. Never `error()` on purpose. |
| **No clock, no randomness, no I/O**: `os.time`, `os.clock`, `os.date`, `math.random`, `io`, `require` are sandboxed | Time is `ctx.height` (about 2 min a block). Randomness is a seeded PRNG from inputs, or commit-reveal. The bundler rejects these calls. |
| **Lua 5.3**, not 5.4 | No `<const>` / `<close>`; integer math only where JS must agree (`math.tointeger`, `//`, `&`). The bundler rejects 5.4 syntax. |
| **About 2 KB of tags per message** | Small fields only. Large content is its own Arweave upload; store its 43-character id (`txid()`). |
| **No process-to-process messages** | One process per app. Anything outside it goes through a trusted worker (references, "Workers"). |
| **Code is fixed at spawn** | No patches. A code change is a new process (`permaweb-deploy`, "Redeploying"). Plan pause and export from the first version. |
| **A preview's `from` is self-reported** | Never treat a preview reply as proof of who sent it. |

## Writing a feature

1. Start from the generated file: the kind's template carries the
   patterns (`records`: owners, versions, nonces, paging; `game`: seeded
   rules and a leaderboard that replays moves).
2. Name handlers `<Feature><Verb>` and reads `<Feature><Noun>`
   (`EntriesAdd`, `EntriesList`), so features never collide; the bundler
   fails on a duplicate.
3. One read per screen: return exactly what the page shows, paged and
   capped. Never return a whole table; state grows without limit.
4. Writes that a user may resend take a `Nonce` and go through `once()`.
5. IDs come from the slot (`"r" .. ctx.slot`), never from a tag. In a
   preview the slot is `"pending"`: the front end matches its pending
   write to the confirmed one by `Nonce`.
6. Put the feature's limits in `App.limits.<feature>`.

`references/patterns.md` has the larger patterns: records with versions,
pointer records for large content, incremental sync, roles, commit-reveal,
workers, upgrades. Pick by the app; most need only the first.

## Testing in the simulator

`process/test/<feature>.test.js` runs the real bundle in local Lua 5.4
(wasmoon) with the node's sandbox and key lowercasing applied, so a test
that passes here behaves the same on arweave.net.

```js
import { ADDR, createSim } from "../../tools/lib/lua-sim.mjs";
const sim = await createSim();                       // spawned by ADDR.owner
const r = await sim.send(ADDR.alice, "EntriesAdd", { Text: "hi", Nonce: "n1" });
await sim.read("EntriesList", { limit: 10 });        // a read on confirmed state
await sim.read("EntriesList", {}, { pending: [[ADDR.bob, "EntriesAdd", { Text: "x" }]] }); // optimistic
await sim.preview(ADDR.bob, "EntriesAdd", { Text: "" }); // { error } without changing state
await sim.block([[ADDR.alice, …], [ADDR.bob, …]], { order: "shuffle" }); // one block
sim.mine(30);                                         // advance block height
const c = await sim.commutes(msgs, (s) => s.read("EntriesList")); // { ok, first, differ }
```

`ADDR` has `owner`, `alice`, `bob` and `carol`, all mixed-case, so a test
catches a lowercased address. Cover, per feature: the happy path, each
rejection (with its reason), the nonce resend, ownership, and a
`commutes` check for any two writes that can share a block.

`node tools/pw.mjs check process <feature>` runs the bundle lint, the doc
check and the feature's tests. `node tools/pw.mjs remote-check` runs the
bundle on arweave.net's own `lua@5.3a` for free (`permaweb-deploy`); use
it when a test passes but you doubt the node agrees.

## Trying it by hand

`node tools/pw.mjs dev --no-web` starts the devnode (`permaweb-deploy`,
"The devnode"); then `node tools/pw.mjs send EntriesAdd Text=hi --as bob`,
`node tools/pw.mjs read EntriesList`, `node tools/pw.mjs state`. Pass the
action and each `Key=Value` as separate arguments.
