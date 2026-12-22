-- {{TITLE}}. Each handler validates its tags, rejects with a reason
-- (reject records it for Reads.Rejected), and keys maps by key(x).
-- Patterns: skills/permaweb-process.

Setup(function(app)
  app.{{feature}} = app.{{feature}} or {}
end)

--- Describe what this write does.
--- @tags Name (what it holds), Nonce? (resend-safe)
Handlers.{{Feature}}Do = function(app, msg, ctx)
  if not once(app, ctx, msg.nonce) then return { duplicate = true } end
  return reject(app, ctx, "{{Feature}}Do is not implemented yet")
end

--- Describe what this read returns.
--- @params none
Reads.{{Feature}}Get = function(app, req)
  return { {{feature}} = app.{{feature}} }
end
