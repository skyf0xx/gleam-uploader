-- Runtime: the last part of every bundled process. Tool-owned.
-- Entry points the node calls (lua@5.3a on process@1.0, arweave-scheduler@1.0):
--   compute(base, assignment)  once per confirmed slot; slot 0 is the process itself
--   apply(base, req)           the same handlers on the URL params: optimistic previews, never stored
--   read(base, req)            Reads[req.action](app, req) as JSON
--   json(base) / view(base)    the state as JSON
-- compute never raises: a slot that errors is never stored, so one uncaught
-- error would block the process for good.

local RECENT = 50

-- L1 tags arrive lowercased; ANS-104 and URL params keep their case.
local function normalize(raw)
  local msg = {}
  if type(raw) ~= "table" then return msg end
  for k, v in pairs(raw) do
    if type(k) == "string" then msg[string.lower(k)] = v end
  end
  return msg
end

local function ensure(base)
  base.app = base.app or {}
  base.app.rejected = base.app.rejected or {}
  base.meta = base.meta or {}
  RunSetups(base.app)
  return base
end

local function run(base, raw, ctx)
  ensure(base)
  local msg = normalize(raw)
  local action = msg.action
  ctx.action = action
  ctx.outbox = ctx.outbox or {}
  ctx.send = function(out) ctx.outbox[#ctx.outbox + 1] = out end
  local handler = action and Handlers[action]
  local reply
  if not handler then
    reply = reject(base.app, ctx, "unknown action " .. tostring(action))
  elseif base.app.paused and not Open[action] then
    reply = reject(base.app, ctx, "paused: " .. tostring(base.app.paused))
  else
    local ok, res = pcall(handler, base.app, msg, ctx)
    if ok then reply = type(res) == "table" and res or { ok = true }
    else reply = reject(base.app, ctx, "handler error: " .. tostring(res)) end
  end
  reply.action = action
  reply.slot = ctx.slot
  return reply
end

function compute(base, assignment)
  local ok, err = pcall(function()
    local slot = tonumber(assignment.slot) or -1
    local body = assignment.body
    local ctx = { slot = slot, preview = false, height = tonumber(assignment["block-height"]) }
    ensure(base)
    base.meta["at-slot"] = slot
    base.meta["block-height"] = assignment["block-height"]
    local got, committers = pcall(ao.get, "committers", body)
    ctx.from = got and type(committers) == "table" and committers[1] or nil
    if slot == 0 then -- the process message: its signer owns the process
      base.app.owner = ctx.from
      base.results = { output = { body = "initialized" } }
      return
    end
    local reply = run(base, body, ctx)
    base.meta.last = reply
    base.meta.processed = (base.meta.processed or 0) + 1
    base.results = { output = { body = tostring(reply.action) .. " @" .. slot } }
    if #ctx.outbox > 0 then
      local outbox = {}
      for i, out in ipairs(ctx.outbox) do outbox[tostring(i)] = out end
      base.results.outbox = outbox
      base.meta.sent = base.meta.sent or {}
      for _, out in ipairs(ctx.outbox) do
        table.insert(base.meta.sent, 1, { slot = slot, target = out.target, action = out.action })
      end
      while #base.meta.sent > RECENT do table.remove(base.meta.sent) end
    end
  end)
  if not ok then
    ensure(base)
    base.meta["last-error"] = tostring(err)
    base.results = { output = { body = "error: " .. tostring(err) } }
  end
  return base
end

-- …/apply&action=X&k=v&from=<address>/…  `from` is self-reported: never proof.
-- height is the last confirmed block's, so deadlines read the same in a preview.
function apply(base, req)
  ensure(base)
  local ctx = { slot = "pending", preview = true, from = req and req.from or nil, height = tonumber(base.meta and base.meta["block-height"]) }
  base.meta.preview = (base.meta.preview or 0) + 1
  base.meta.last = run(base, req, ctx)
  return base
end

-- Deterministic JSON: sorted keys, sequences as arrays, integral numbers
-- without ".0", empty tables as []. The node's own JSON codec writes nested
-- tables as links, so the process encodes its own.
local function encode(v)
  local t = type(v)
  if t == "nil" then return "null" end
  if t == "boolean" then return tostring(v) end
  if t == "number" then
    if v ~= v or v == math.huge or v == -math.huge then return "null" end
    if v == math.floor(v) and math.abs(v) < 2^53 then return string.format("%d", v) end
    return string.format("%.17g", v)
  end
  if t == "string" then
    return '"' .. v:gsub('[%c"\\]', function(c)
      local map = { ['"'] = '\\"', ['\\'] = '\\\\', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }
      return map[c] or string.format("\\u%04x", c:byte())
    end) .. '"'
  end
  if t == "table" then
    local n, count = #v, 0
    for _ in pairs(v) do count = count + 1 end
    if n > 0 and count == n then
      local out = {}
      for i = 1, n do out[i] = encode(v[i]) end
      return "[" .. table.concat(out, ",") .. "]"
    end
    if count == 0 then return "[]" end
    local keys = {}
    for k in pairs(v) do keys[#keys + 1] = tostring(k) end
    table.sort(keys)
    local out = {}
    for _, k in ipairs(keys) do
      local val = v[k]
      if val == nil then val = v[tonumber(k)] end
      out[#out + 1] = encode(k) .. ":" .. encode(val)
    end
    return "{" .. table.concat(out, ",") .. "}"
  end
  return "null"
end
Encode = encode

Reads.Rejected = function(app) return { rejected = app.rejected } end

function read(base, req)
  ensure(base)
  local q = normalize(req)
  local fn = q.action and Reads[q.action]
  local ok, res = pcall(function()
    if not fn then return { error = "unknown read", action = q.action } end
    return fn(base.app, q)
  end)
  if not ok then res = { error = tostring(res) } end
  return { ["content-type"] = "application/json", body = encode(res) }
end

function view(base, _req)
  ensure(base)
  return {
    app = base.app,
    ["at-slot"] = base.meta["at-slot"],
    ["block-height"] = base.meta["block-height"],
    last = base.meta.last,
    processed = base.meta.processed or 0,
    ["last-error"] = base.meta["last-error"],
  }
end

function json(base, req)
  return { ["content-type"] = "application/json", body = encode(view(base, req)) }
end
