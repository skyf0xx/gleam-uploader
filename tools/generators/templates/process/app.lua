-- {{NAME}}: the process's identity and the controls every app carries.
-- Features live in process/features/<name>.lua; the bundler adds the prelude
-- (Handlers, Reads, App, Setup, helpers) before this file and the runtime after.
-- The signer of the process transaction (slot 0) is app.owner.

App.name = "{{NAME}}"
App.version = 1 -- bump when a read changes shape; front ends compare it
-- Limits every handler checks and the front end validates against (Reads.Config).
App.limits = {}

-- Pause is the only emergency brake: deployed code can't be patched.
Open.Pause, Open.Unpause, Open.SetFrontend = true, true, true

--- Points every front end at the newest build, so older builds can show "a newer version is available" and link to the stable link. Owner only.
--- @tags Id (the front end's manifest id), Reference (optional: the stable link's reference id)
Handlers.SetFrontend = function(app, msg, ctx)
  if not owner_only(app, ctx) then return reject(app, ctx, "only the owner can set the front end") end
  local id, why = txid(msg.id, "Id")
  if not id then return reject(app, ctx, why) end
  local ref
  if msg.reference ~= nil then
    ref, why = txid(msg.reference, "Reference")
    if not ref then return reject(app, ctx, why) end
  end
  app.frontend = { id = id, reference = ref, slot = ctx.slot }
  return { frontend = id }
end

--- Stops every write except owner controls. Owner only.
--- @tags Reason (1-140 characters)
Handlers.Pause = function(app, msg, ctx)
  if not owner_only(app, ctx) then return reject(app, ctx, "only the owner can pause") end
  local reason, why = text(msg.reason, "Reason", 1, 140)
  if not reason then return reject(app, ctx, why) end
  app.paused = reason
  return { paused = reason }
end

--- Resumes writes. Owner only.
--- @tags none
Handlers.Unpause = function(app, msg, ctx)
  if not owner_only(app, ctx) then return reject(app, ctx, "only the owner can unpause") end
  app.paused = nil
  return { paused = false }
end

--- Name, version, owner, limits, pause state and the newest front end.
--- @params none
Reads.Config = function(app)
  return { name = App.name, version = App.version, owner = app.owner, limits = App.limits, paused = app.paused or false, frontend = app.frontend }
end
