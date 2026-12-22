---
name: hedgehog-permaweb-loop
description: Use for every unit of work on the permaweb-os-app core, from planning intake (the app's shape, its features and their kinds) through the shell layer, each feature's process → ui layers, and the ship layer, gated by `hedgehog verify` and committed one layer at a time. Triggers on "next step", "what's next", or the start of any work session on a bootstrapped permaweb-os-app project. Also covers raising this core's gaps as Hedgehog issues during the build, the review checklist, the Correction Protocol, and the Stop Condition.
---

# Hedgehog permaweb loop

The core-specific half of the build loop. The core-neutral half (claim →
dispatch → verify, debt and decisions, the test-depth and review rule,
the Friction log, the Correction Protocol, the Stop Condition) is
`hedgehog-orchestrating`; this skill names those sections rather than
restating them.

`core.yaml` declares `pattern: vertical-slice`: `{module}` is a feature
name, and each feature is one intent with a `process` → `ui` chain.
`shell` is `once: true` and comes first; `ship` is `once: true` and
`exclusive: true`, and unlocks when every feature has finished `ui`. It is
the integration point where the `reviewer` pass lands. For a frontend or
full app it also makes the share image `og/og.png` (`permaweb-frontend`,
references, "Icons and share previews"): `check ship` fails without it,
because an image added after launch takes a redeploy at a new id.

## Planning intake

Run once per request, before `shell` is claimed.

1. **Ask how to take intake**, as its own question, and end the turn on
   it: mechanical (what the app does, who uses it, what each screen or
   action is) or the full BMAD shelf (`hedgehog-planning-intake`).
   Recommend mechanical for an app of one to three features.
2. **Check what is possible.** Compare the request with "Not possible
   today" below. When part of it is out of reach, say which part and why,
   and propose the closest app that works (a relay through a trusted
   worker, block-height deadlines, a claimed rather than verified score).
   Get agreement before going on.
3. **Decide the shape** and say why, in one or two sentences:
   - **frontend**: nothing is shared between users and no writer needs
     verifying. Content, docs, single-player games, tools that keep data
     in the browser, a page that only displays an existing process.
   - **full**: several people write shared state, the sender must be
     verified, or the order and durability of writes matter. Polls,
     guestbooks, registries, leaderboards, turn-based games, approvals.
   - **backend**: a process with no UI of its own, used from the CLI, by
     agents or by other people's front ends.

   Prefer the smaller shape: a game can ship frontend-only with scores in
   the browser and add a process later. Everything that must be trusted
   goes in the process; the front end is a view and can be replaced.
4. **Decide the features**, each with a kind (`node tools/pw.mjs help`
   lists them): `records` (owned, versioned items with a paged list),
   `game` (a seeded canvas game; with a process, a leaderboard that
   replays moves), `page` (static content), `local` (an interactive tool
   whose data stays in the browser), `process` (handlers and reads,
   starting blank). Pick the kind whose template is closest; the layer
   adapts it. One feature is one page and one slice of process state,
   except that a `page` or `local` feature can render as a section of the
   landing page instead (`--on-index`): use it for a one-page site, or for
   content that belongs on `/`. A landing page with no other pages is one
   or more `--on-index` features. Propose the list and get explicit
   go-ahead.
5. **Record it.** `node tools/pw.mjs app --shape <shape> --name "<Name>"
   --description "<one line>"`, then `node tools/pw.mjs feature add
   <snake_name> --kind <kind> [--title "<Title>"] [--on-index]` per
   feature. `node
   tools/pw.mjs feature list` shows which layers each feature builds.
   For an app with a front end, tell the user in one line: "Your app
   carries a small 'Built and published with Gleam Build Factory' credit,
   linking to Gleam Build Factory, in its bottom-right corner; say if you
   want it changed or removed."
   If they do, run `node tools/pw.mjs credit off` (or `credit "<text>"`).
6. **Add one intent per feature**: `hedgehog intent add --id <name>
   --goal "<what it does for the user>" --outcome "<the handlers, reads
   and page it ends with>"`, then `hedgehog plan` and `hedgehog status`.
7. **Commit** `chore(planning): intake` (including `app.json`), then hand
   off to `bootstrap` (first intake) or The Loop.

### Not possible today

On arweave.net as of this core's release (`permaweb-update` re-checks):

- **No process-to-process messages**: tokens, AMMs, markets, anything
  where one process acts on another's reply. A trusted worker can relay
  (`permaweb-process`, "Workers"), with the trust visible in state.
- **No clock**: block height is the time, about 2 min a block. No
  deadline finer than a few minutes.
- **Slow confirmation**: about 20 min, sometimes 45. The UI shows the
  write at once from the node's optimistic state (about 10 s), but
  nothing real-time: no live multiplayer, chat that feels instant, or
  auctions that close on the second.
- **Writers pay**: each message costs about 0.000034 AR from the sender's
  own wallet. Reads are free.
- **Small messages**: about 2 KB of tags per message. Larger content is
  its own Arweave upload, and the process stores its id.
- **No new names**: nobody can create a `<name>.arweave.net` today. A
  name the user already holds can be linked (`permaweb-deploy`,
  "Permaweb Names"); otherwise the app's share link is its short link
  (`https://<number><unit>.arweave.net/`).

## The generator step

Every layer starts from a generator, named under LAYER SHAPE in the packet (`core.yaml`'s `scaffold` field).
After claiming a layer, run that command, then dispatch. The generator
writes the feature's kind template into the layer's scope; `permaweb-eng`
adapts it and never hand-writes what it produces. A generator that
prints "nothing to generate" means the layer is a no-op (below).

## No-op layers

`node tools/pw.mjs feature list` shows `no-op` for a half the app does
not have: `process` on a frontend app or a `page` / `local` feature,
`ui` on a backend app. Claim the task and run `hedgehog verify` at once,
with no dispatch: nothing in its scope changed, so it closes as a no-op.

## The Loop

The cycle is `hedgehog-orchestrating`'s. For this core:

- **Dispatch every building packet to `permaweb-eng`.** If a dispatch by
  name reports the agent as not found, as expected right after
  `init`/`update` installed it this same session, see root CLAUDE.md's
  "Delegating on this host" note rather than treating it as fatal.
- **Before a feature's `ui`:** its `process` layer is complete, so the
  island can be built against the real handlers' names, tags and limits
  (`node tools/pw.mjs bundle` lists them with their docs).
- **After the first `ui` layer passes, offer the visibility step:** `pnpm
  dev` (run in the background) starts the devnode and the site; give the
  user `http://localhost:4321/<feature>`. The dev panel switches identity
  (alice, bob, carol, owner) and chain speed. For a backend app, `node
  tools/pw.mjs dev --no-web` and `node tools/pw.mjs send|read`. Advisory;
  it never blocks a layer. Stop the servers before the next dispatch
  (`astro dev stop`, then the `pw dev` process).
- **Friction:** log anything that contradicts this core's skills or tools
  the moment it is hit (`hedgehog-orchestrating`'s "Friction log"), then
  raise it under "Filing issues as you build".

## Filing issues as you build

This core is new and the permaweb under it is changing, so its gaps are
raised as Hedgehog issues while the build runs, not batched for
`tweaker`. A candidate is any of:

- a friction row: arweave.net behavior that contradicts this core's
  skills, an unclear instruction, a check that passed on broken work or
  failed on correct work, a tool that crashed;
- an improvement you can see that would make the next app faster to
  build or better for its users: a feature kind or template that should
  exist, a generator step done by hand, a pattern the skills lack, a
  better default.

`permaweb-eng` reports candidates under an `ISSUES:` line in its report;
the orchestrating session drafts them, and adds its own. Product bugs in
the user's own app are not candidates.

1. **Draft at once**, when the candidate appears. `filing-issues` owns
   the mechanics and `pr-writing` the wording. Open the body with a line
   naming `skyf0xx/hedgehog-core-permaweb-os-app` as the repo the fix
   lands in, then the file it targets, the defect or gap, a proposed fix,
   and acceptance criteria. Labels: `bug` and `help wanted` for a defect,
   `suggestion` for an improvement.
2. **Check for a duplicate**: `gh issue list --repo skyf0xx/hedgehog
   --state all --search "<key terms>"`. On a match, offer a comment on
   that issue in place of a new one.
3. **Raise it at the next report to the user**, after the current layer's
   verify, never mid-dispatch. Show the repo, labels, title and body
   verbatim, and create it on an explicit go-ahead on that exact content
   with `gh issue create --repo skyf0xx/hedgehog`. Report the URL. A
   decline drops that draft; the build never waits on an answer.
4. **Close the row.** For a draft that came from a friction row:
   `hedgehog friction resolve <id> --reason "filed <url>"`, or `--reason
   "declined"`. `tweaker` then has nothing left to re-file.

`tweaker`'s rules for issue creation still apply: never on the project's
own repo, and approval of one issue is never approval of another.

## Review checklist (the `ship` layer's `reviewer` pass)

- Every handler validates its tags and returns `reject(...)` on bad
  input; none can raise an uncaught error on any input.
- Map keys go through `key()`; addresses keep their case in values.
- Handlers that can land in one block in any order are commutative, or
  use versions; the tests prove it with `sim.commutes`.
- Repeatable writes take a `Nonce` and go through `once()`.
- Every list read is paged and capped; no read returns a whole table.
- Each island renders the build-time snapshot until mounted; no relative
  times; timestamps are UTC.
- Process state is rendered as text only (no `dangerouslySetInnerHTML`);
  URLs from state allow only `https:` and `ar://`.
- The client-side validation matches the Lua handler's (the feature's UI
  test checks it), so a doomed message is never signed.
- No wallet, key or secret in any file.
- Frontend or full app: `og/og.png` shows what the site is, and its
  title and text read at card size (about 500 px wide); `og:description`
  is a real sentence about the app.

## Correction Protocol

`hedgehog-orchestrating`'s "Correction Protocol". For this core:

- A correction to one feature reruns that feature's chain from the
  corrected layer (`hedgehog reopen <task-id> --confirm`). `ship` reruns
  once every affected feature has finished `ui` again.
- A change to `app.json`'s shape is a re-plan, not a correction.
- After a deploy, a change to any `process/` file means a new process
  (`permaweb-deploy`, "Redeploying"): say so before the correction
  starts, because the deployed state does not carry over.

## Stop Condition

`hedgehog-orchestrating`'s "Stop Condition". Before naming the ways
forward, offer `pnpm dev` so the user can try every feature locally as
each dev identity. Name deploying as one of the ways forward, with what
`node tools/pw.mjs deploy --plan` says it will cost; deploy only when the
user asks (`permaweb-deploy`). New scope is a new feature: run Planning
intake again for it (`pw feature add`, then `hedgehog intent add`).
