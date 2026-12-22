-- {{TITLE}}: a verified leaderboard. Players submit their moves, not a score;
-- the process replays them with the same rules as src/features/{{feature}}/rules.js
-- and computes the score itself. Keep the two in step: the parity test in
-- process/test/{{feature}}.test.js runs both on the same inputs.
--
-- The starter rules are a placeholder: a seeded board of SIZE numbers, and a
-- move string picks up to PICKS distinct cells (hex digits); the score is the sum.

local M = 0xFFFFFFFF
local SIZE, PICKS, ROUND_BLOCKS, KEEP_ROUNDS, TOP = 12, 5, 720, 14, 20
App.limits.{{feature}} = { size = SIZE, picks = PICKS, ["round-blocks"] = ROUND_BLOCKS, top = TOP }

local Rules = {}

-- mulberry32 in 64-bit integer math, masked to 32 bits: identical in JS.
function Rules.rng(seed)
  local a = seed & M
  return function()
    a = (a + 0x6D2B79F5) & M
    local t = a
    t = ((t ~ (t >> 15)) * (t | 1)) & M
    t = (t ~ ((t + (((t ~ (t >> 7)) * (t | 61)) & M)) & M)) & M
    return (t ~ (t >> 14)) & M
  end
end

function Rules.board(round)
  local next, cells = Rules.rng((round * 2654435761 + 12345) & M), {}
  for i = 1, SIZE do cells[i] = next() % 10 end
  return cells
end

-- The score for a move string, or nil and the reason it's invalid.
function Rules.replay(round, moves)
  if type(moves) ~= "string" or #moves < 1 or #moves > PICKS then return nil, "moves must be 1-" .. PICKS .. " picks" end
  local cells, seen, score = Rules.board(round), {}, 0
  for i = 1, #moves do
    local c = tonumber(moves:sub(i, i), 16)
    if not c or c >= SIZE then return nil, "move " .. i .. " is not a cell" end
    if seen[c] then return nil, "move " .. i .. " repeats a cell" end
    seen[c], score = true, score + cells[c + 1]
  end
  return score
end

Setup(function(app)
  app.{{feature}} = app.{{feature}} or { rounds = {} }
end)

--- Submits a run for a round; the process replays the moves and keeps each player's best.
--- @tags Round (current or just ended: floor(block height / 720)), Moves (1-5 hex digits, one per picked cell)
Handlers.{{Feature}}Score = function(app, msg, ctx)
  local s = app.{{feature}}
  local round, why = int(msg.round, "Round", 0)
  if not round then return reject(app, ctx, why) end
  if not ctx.from then return reject(app, ctx, "no sender") end
  if ctx.height and not ctx.preview then
    local now = ctx.height // ROUND_BLOCKS
    if round ~= now and round ~= now - 1 then return reject(app, ctx, "round " .. round .. " is closed") end
  end
  local score, bad = Rules.replay(round, msg.moves)
  if not score then return reject(app, ctx, bad) end
  local r, who = tostring(round), key(ctx.from)
  s.rounds[r] = s.rounds[r] or {}
  local prev = s.rounds[r][who]
  if not prev or score > prev.score then s.rounds[r][who] = { by = ctx.from, score = score, moves = msg.moves, slot = ctx.slot } end
  for k in pairs(s.rounds) do
    if tonumber(k) <= round - KEEP_ROUNDS then s.rounds[k] = nil end
  end
  return { round = round, score = score, best = s.rounds[r][who].score }
end

--- The top scores for a round.
--- @params round
Reads.{{Feature}}Board = function(app, req)
  local round = math.tointeger(tonumber(req.round))
  local list = {}
  for _, e in pairs(round and app.{{feature}}.rounds[tostring(round)] or {}) do list[#list + 1] = { by = e.by, score = e.score, slot = e.slot } end
  local players = #list
  local slot = function(e) return tonumber(e.slot) or math.huge end
  table.sort(list, function(a, b)
    if a.score ~= b.score then return a.score > b.score end
    if slot(a) ~= slot(b) then return slot(a) < slot(b) end
    return a.by < b.by
  end)
  while #list > TOP do table.remove(list) end
  return { round = round, players = players, entries = list }
end

--- Scores a move string without submitting it (the same replay the process runs).
--- @params round, moves
Reads.{{Feature}}Check = function(app, req)
  local round = math.tointeger(tonumber(req.round))
  if not round then return { error = "round must be a whole number" } end
  local score, why = Rules.replay(round, req.moves)
  return score and { score = score } or { error = why }
end
