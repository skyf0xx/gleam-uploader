-- {{TITLE}}: records with an owner and a version (permaweb-process, "Records").
-- Ids come from the slot ("r12"), so every node derives the same id. In a
-- preview the slot is "pending": the front end matches its pending add to the
-- confirmed record by Nonce.

local MAX_TEXT, MAX_ITEMS = 280, 5000
App.limits.{{feature}} = { text = MAX_TEXT, items = MAX_ITEMS }

Setup(function(app)
  app.{{feature}} = app.{{feature}} or { items = {}, order = {}, count = 0 }
end)

local function writable(s, msg, ctx)
  local item = s.items[msg.id or ""]
  if not item or item.deleted then return nil, "no such item" end
  if key(item.by) ~= key(ctx.from) then return nil, "only its author can change it" end
  if math.tointeger(tonumber(msg.version)) ~= item.version then return nil, "conflict: the item changed (version " .. item.version .. "); reload and retry" end
  return item
end

--- Adds an item.
--- @tags Text (1-280 characters), Nonce? (any string; a resend with the same Nonce is ignored)
Handlers.{{Feature}}Add = function(app, msg, ctx)
  local s = app.{{feature}}
  local body, why = text(msg.text, "Text", 1, MAX_TEXT)
  if not body then return reject(app, ctx, why) end
  if not ctx.from then return reject(app, ctx, "no sender") end
  if s.count >= MAX_ITEMS then return reject(app, ctx, "full: " .. MAX_ITEMS .. " items") end
  if not once(app, ctx, msg.nonce) then return { duplicate = true, nonce = msg.nonce } end
  local id = "r" .. tostring(ctx.slot)
  s.items[id] = { id = id, by = ctx.from, text = body, version = 1, slot = ctx.slot, updated = ctx.slot, nonce = msg.nonce }
  s.order[#s.order + 1] = id
  s.count = s.count + 1
  return { id = id, version = 1, nonce = msg.nonce }
end

--- Edits your own item. Version must be the item's current version.
--- @tags Id, Version, Text (1-280 characters)
Handlers.{{Feature}}Edit = function(app, msg, ctx)
  local s = app.{{feature}}
  local item, why = writable(s, msg, ctx)
  if not item then return reject(app, ctx, why) end
  local body, bad = text(msg.text, "Text", 1, MAX_TEXT)
  if not body then return reject(app, ctx, bad) end
  item.text, item.version, item.updated = body, item.version + 1, ctx.slot
  return { id = item.id, version = item.version }
end

--- Deletes your own item. Version must be the item's current version.
--- @tags Id, Version
Handlers.{{Feature}}Remove = function(app, msg, ctx)
  local s = app.{{feature}}
  local item, why = writable(s, msg, ctx)
  if not item then return reject(app, ctx, why) end
  item.deleted, item.text, item.version, item.updated = true, nil, item.version + 1, ctx.slot
  s.count = s.count - 1
  return { id = item.id, deleted = true }
end

--- Items, newest first, a page at a time.
--- @params after? (the last id of the previous page), limit? (1-50, default 20)
Reads.{{Feature}}List = function(app, req)
  local s, ids = app.{{feature}}, {}
  for i = #s.order, 1, -1 do ids[#ids + 1] = s.order[i] end
  local out = page(ids, function(id)
    local item = s.items[id]
    return item and not item.deleted and item or nil
  end, req.after, req.limit, 50)
  out.count = s.count
  return out
end

--- One item, including deleted ones (so a syncing client sees the deletion).
--- @params id
Reads.{{Feature}}Get = function(app, req)
  return { item = app.{{feature}}.items[req.id or ""] }
end
