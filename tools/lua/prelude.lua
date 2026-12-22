-- Prelude: the first part of every bundled process (tools/pw.mjs bundle).
-- Tool-owned; app code lives in process/app.lua and process/features/*.lua.
--
-- Globals shared with app code:
--   Handlers.<Action> = function(app, msg, ctx) -> reply   writes (one per message)
--   Reads.<Action>    = function(app, req)       -> table   free queries
--   App                                                    name, version, limits
--   Setup(function(app) ... end)                           state defaults, run before every message
--   Open[<Action>] = true                                  actions allowed while paused
-- Helpers: key, reject, once, text, int, txid, owner_only, page.

Handlers, Reads, App, Open = {}, {}, { name = "app", version = 1, limits = {} }, {}

local setups = {}
function Setup(fn) setups[#setups + 1] = fn end
function RunSetups(app) for _, fn in ipairs(setups) do fn(app) end end

local REJECTS, NONCES = 20, 200

-- The node lowercases every table key when it stores state; values keep their
-- case. Key maps by key(x) and keep the original inside the value.
function key(s) return string.lower(tostring(s)) end

-- Records a rejection in a bounded ring (Reads.Rejected) and returns the reply.
function reject(app, ctx, why, extra)
  app.rejected = app.rejected or {}
  table.insert(app.rejected, 1, { slot = ctx.slot, by = ctx.from, error = why, action = ctx.action, extra = extra })
  while #app.rejected > REJECTS do table.remove(app.rejected) end
  return { error = why }
end

-- Idempotency: true the first time (sender, nonce) is seen, false on a repeat.
-- A message without a Nonce is always new. Previews never record.
function once(app, ctx, nonce)
  if nonce == nil or nonce == "" then return true end
  app.nonces = app.nonces or { list = {}, seen = {} }
  local k = key(tostring(ctx.from) .. ":" .. nonce)
  if app.nonces.seen[k] then return false end
  if ctx.preview then return true end
  app.nonces.seen[k] = true
  table.insert(app.nonces.list, k)
  while #app.nonces.list > NONCES do app.nonces.seen[table.remove(app.nonces.list, 1)] = nil end
  return true
end

-- A string tag of min..max characters (bytes), or nil and the reason.
function text(v, name, min, max)
  if type(v) ~= "string" then return nil, name .. " is required" end
  if #v < (min or 1) then return nil, name .. " must be at least " .. (min or 1) .. " characters" end
  if max and #v > max then return nil, name .. " must be at most " .. max .. " characters" end
  return v
end

-- A whole-number tag in [min, max], or nil and the reason.
function int(v, name, min, max)
  local n = math.tointeger(tonumber(v))
  if not n then return nil, name .. " must be a whole number" end
  if min and n < min then return nil, name .. " must be at least " .. min end
  if max and n > max then return nil, name .. " must be at most " .. max end
  return n
end

-- A 43-character Arweave id or address, or nil and the reason.
function txid(v, name)
  if type(v) ~= "string" or #v ~= 43 or not v:match("^[%w_%-]+$") then return nil, name .. " must be a 43-character id" end
  return v
end

function owner_only(app, ctx)
  return ctx.from ~= nil and key(ctx.from) == key(app.owner or "")
end

-- Pages a list of ids already in display order: { items, next }.
-- `after` is the last id of the previous page; limit is capped at max.
function page(ids, get, after, limit, max)
  limit = math.min(math.tointeger(tonumber(limit)) or 20, max or 50)
  local out, started = {}, after == nil or after == ""
  for _, id in ipairs(ids) do
    if started then
      if #out >= limit then return { items = out, next = out[#out].id } end
      local item = get(id)
      if item then out[#out + 1] = item end
    elseif id == after then
      started = true
    end
  end
  return { items = out }
end
