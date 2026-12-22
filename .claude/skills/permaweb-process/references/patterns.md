# Back-end patterns

Patterns for the process half, in this core's runtime (`Handlers.X(app,
msg, ctx)`, `Reads.X(app, req)`, the prelude helpers). Records (1) is the
`records` kind's template and is tested; the others follow from measured
node behavior but are not built as templates yet. Test a new one in the
simulator, then with `pw remote-check`, before deploying it.

| App | Patterns |
|---|---|
| Guestbook, registry, profiles | 1, 2 for avatars or long text, 3 |
| Task board, listings, approvals | 1, 3, 4 |
| Polls, sealed bids, games with hidden moves | 5, with block-height deadlines |
| Anything needing outside data or another process | 6 |
| Anything expected to live long | 4 and 7 from day one |

## 1. Records with owners and versions

The `records` kind. Each item: `{ id, by, version, slot, updated, nonce,
… }`, under `app.<feature>.items[id]`, with an `order` list for paging.

- **IDs from the slot**: `"r" .. ctx.slot`, a string key. Every node
  derives the same id.
- **Compare-and-set**: edit and remove name the current `Version`. Two
  edits in one block both claim the same version: one wins, the other is
  a recorded conflict ("reload and retry"). Use this for any write that
  can't be made commutative.
- **Ownership** comes from `ctx.from` at create, never from a tag.
  Compare with `key()` on both sides.
- **Soft delete**: set `deleted`, bump the version, clear the fields. The
  id is never reused and syncing clients see the deletion.
- **Indexes** (per owner, per kind) are maintained in the handler that
  changes the record, keyed by `key()`.
- **Paged reads** with `page(ids, get, after, limit, max)`, newest first.

## 2. Pointer records for large content

Tags hold about 2 KB, so a record keeps a pointer: `{ ref = <txid>, size,
type, sha }`. The front end uploads the content first (free up to 100 KB
through `up.arweave.net`), then sends the write with `Ref=<txid>`.
Validate the ref with `txid()`. The process can't fetch it, so it can't
check the content; when that matters, the client sends a size and hash
and the front end verifies them on load.

## 3. Incremental sync

A bounded change log lets clients fetch only what changed:

```lua
local LOG = 500
local function log_change(s, ctx, item)
  s.changes = s.changes or {}
  table.insert(s.changes, { slot = ctx.slot, id = item.id, version = item.version, deleted = item.deleted })
  while #s.changes > LOG do table.remove(s.changes, 1) end
end

--- Items changed after a slot; reset = true when the client is too far behind.
--- @params slot (the last slot the client saw)
Reads.EntriesSince = function(app, req)
  local s, since, out = app.entries, tonumber(req.slot) or 0, {}
  local oldest = s.changes and s.changes[1] and s.changes[1].slot or 0
  if since < oldest - 1 then return { reset = true } end
  for _, c in ipairs(s.changes or {}) do
    if type(c.slot) == "number" and c.slot > since then out[#out + 1] = s.items[c.id] end
  end
  return { changes = out }
end
```

Only log in confirmed runs (`if not ctx.preview`), or the optimistic
log grows from previews.

## 4. Roles and the pause switch

`app.lua` already has `Pause`, `Unpause` and the owner (slot 0's signer).
Add roles when more than one person administers:

- `app.roles[key(addr)] = { admin = true }`, granted and revoked by the
  owner.
- Ownership transfer is two steps (`Offer To=…`, then `Accept` from the
  new address), so a typo can't lock everyone out.
- Pausing is the only emergency tool, since code can't be patched. Every
  app with shared state keeps it.

## 5. Commit-reveal

Tags are public before confirmation and block order is arbitrary, so
anyone can copy or front-run a vote, bid or move.

1. Before block `H1`: `Commit Hash=sha256(value .. salt .. sender)`.
2. Between `H1` and `H2`: `Reveal Value=… Salt=…`; the process hashes and
   checks.
3. After `H2` the result is final. All revealed salts combined give a
   seed nobody controlled alone (the last revealer can still withhold;
   penalize non-reveals).

Deadlines compare `ctx.height`. Lua here has no hash function: the
feature needs a pure-Lua SHA-256, whose cost per message is untested.

## 6. Workers

A process can't call the web or another process, so a worker the app's
owner runs (a script with its own wallet) bridges the gap:

1. A user sends `JobsRequest Kind=… Input=…`; the process records
   `{ status = "pending", by, input }`.
2. The worker polls a free read for pending jobs, does the work off-chain
   (an API call, another process, a heavy computation), and sends
   `JobsResult Job=<id> Value=…`.
3. The process accepts results only from addresses in `app.workers`.

The trust is explicit and visible in state. Each round trip costs one
message and one more confirmation (about 20 min). Uses: oracles,
cross-process relays, notifications.

## 7. Upgrades

An upgrade is a new process. Prepare from the first version:

- **Schema version**: `App.version`, returned by `Reads.Config`. Handlers
  that meet old-shaped records migrate them lazily.
- **Export**: a paged `Reads.<Feature>Export` returning raw records.
- **A pointer the front end follows**: `SetFrontend` and `Reads.Config`
  (in `app.lua`) point old builds at the newest front end, which knows
  the new process.
- **Moving**: pause the old process, deploy the new one, have the owner
  send import batches (each a message; keep records small), check counts
  against the old export, then switch. The old process stays readable
  forever.
