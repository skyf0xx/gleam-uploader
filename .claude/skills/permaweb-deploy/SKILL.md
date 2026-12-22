---
name: permaweb-deploy
description: Use on the permaweb-os-app core for running the app locally (the devnode), the free remote check against arweave.net, and deploying with the Gleam wallet when the user asks to deploy, publish, ship it live or put it on Arweave. Covers costs, how long each step takes, the stable link and its short form to give the user afterwards, pointing a Permaweb Name they hold at the app, and redeploying. Also use when the user asks how long something takes on the permaweb, or for a permanent or short link to their app.
---

# Permaweb deploy

Everything before a deploy runs locally and costs nothing. A deploy is
the only step that signs, spends AR or publishes, and it happens only
when the user asks for it.

## How long things take

Tell the user these times before they wait, and set every wait in a
command or a poll to match them.

| Step | Typical | Worst seen |
|---|---|---|
| Remote check (`pw remote-check`) | 1–3 s | 15 s (pool retries) |
| Publish files and manifest (free, ≤100 KB each) | about 10 s | — |
| New site's routes resolve | 15 s to 2 min | — |
| New stable link serves the site | about 10 s | — |
| Stable link (and a linked name) serves a new version | about 1 min | — |
| Stable link's short link exists (first deploy only) | about 4 min | about 20 min |
| Upload the process code (L1) | mined in about 2 min | 20 min in the mempool |
| Create the process | mined in about 2 min | 20 min |
| New process readable (reads answer 425 until then) | about 20 min | about 45 min |
| A message in the node's optimistic state | about 10 s | 20 s |
| A message mined | about 2 min | 20 min |
| A message confirmed (its own slot) | about 20 min | about 45 min |
| A message dropped (anchor expired, not charged) | after 50 blocks unmined, about 100 min | — |
| Confirmed read | 1–3 s | 13 s |

## Costs

| What | Cost |
|---|---|
| Front end files of 100 KB or less (stored, compressed) | free |
| The stable link: creating it, and moving it on each deploy | free |
| Moving a linked name: a reference name | free |
| Moving a linked name: a carrier name | about 0.21 AR the first time (new-wallet fee), then about 0.000034 AR |
| A larger file | about 0.003 AR each |
| Process code upload | about 0.003 AR |
| Creating the process | about 0.000034 AR |
| Each message (any user, any write) | about 0.000034 AR, paid by the sender |
| Reads | free |

`node tools/pw.mjs deploy --plan` prints the exact plan and fees from
arweave.net's current prices.

## The devnode (local)

`pnpm dev` runs the devnode (`http://127.0.0.1:8788`) and `astro dev`
(`http://localhost:4321`); `node tools/pw.mjs dev --no-web` runs the
devnode alone. Under an agent, run it in the background; `astro dev`
detaches, so stop both (`astro dev stop`, then the `pw dev` process).

- It serves the same HTTP paths as arweave.net (reads, `/apply` previews,
  `/tx`, `/tx/<id>/status`, the schedule, `/graphql`), so the site's code
  is the same locally and live.
- **Identities**: `alice` (default), `bob`, `carol`, `owner` (the
  process's owner). The page's dev panel switches identity; the CLI
  takes `--as bob`. "My browser wallet" signs with a real extension
  against the devnode, posting nothing to Arweave.
- **Chain speed**: `instant` (every message confirms at once), `quick`
  (a block every 3 s, 2 deep), `realistic` (a block every 2 min, 10 deep:
  the live timings). Set with `--mode` or the dev panel. Use `quick` to
  see pending and confirmed states; `realistic` to feel the live app.
- State persists in `.pw/devnode.json`; the dev panel's Reset clears it.
- Editing `process/*.lua` reloads the process and replays the confirmed
  messages through the new code.
- CLI: `node tools/pw.mjs send <Action> Key=Value … [--as bob]`, `read
  <Read> [k=v …]`, `state`.

## Remote check (free)

`node tools/pw.mjs remote-check` POSTs the bundled process to
`https://arweave.net/~lua@5.3a/…` and runs `Reads.Config` on a fresh
state, on the node's own Lua (luerl, 5.3), uploading nothing. It catches
what local Lua 5.4 can't: a 5.4-only function, a sandboxed call, a
luerl difference. `deploy` runs it first; run it yourself whenever a
process layer passes and you want certainty.

## Deploying

Only when the user asks. Never as a layer, never as a guess.

1. **Nothing in flight**: `hedgehog quiesce` exits 0, and `check ship`
   passes.
2. **Plan**: `node tools/pw.mjs deploy --plan`. Show the user the steps,
   the total in AR, and that everything published is permanent and
   public. When the plan names the signing wallet (`Signed by …`, also
   the "Deploy wallet" line in `CLAUDE.md`), tell the user to unlock that
   wallet in Gleam. On a first deploy the plan also names the landing
   page's credit: relay that line, and run `node tools/pw.mjs credit
   off` (or `credit "<text>"`) at once if the user asks. Get a go-ahead
   on that plan.
3. **Prerequisite**: the Gleam wallet browser extension, unlocked, with
   enough AR for the plan's total (a frontend-only app needs none). If the
   user has no wallet, have them install Gleam
   (`https://gleamwallet.app/download`; source:
   `skyf0xx/gleam-arweave-ao-hyperbeam-wallet`). Suggest another wallet
   only when the user asks for one; deploys sign with Gleam only. Set
   `GLEAM_ADDRESS=<address>` to make the CLI refuse any other wallet.
   Once `deploy.json` has a stable link, every deploy must be signed by
   its `reference.authority`: the CLI says so before the signing page
   opens, and the page refuses any other wallet.
4. **Run** `node tools/pw.mjs deploy` in the background. It prints a
   signing page URL (`http://127.0.0.1:<port>/<token>/`) and opens it.
   Give the user that link, and tell them how many approvals the plan's
   total line names and to keep the page open until it says all are
   done: closing it between approvals stops the deploy partway. Each
   approval (the code upload, the process, the share image, the files,
   the manifest, the stable link, a linked name, SetFrontend) shows its
   decoded tags, fee and size.
   Watch the deploy's output with a background watcher (not a check
   after it ends) for two kinds of line, and relay each one at once:
   - `Approval <k> of <n>: waiting for you to sign …`: tell the user
     approval k of n is ready in the page. With the last one (k = n),
     say in the same message what follows: on a first deploy, "after
     this one, the deploy waits for your permanent link, about 4 min (up
     to 20); I'll tell you when it's ready"; on a redeploy, that the
     share link stays the same, and give it.
   - `Signing done. …`: signing is over. Tell the user what the line
     says is happening and how long it takes.
   Never try to sign on their behalf. `DRY=1` or `--dry` signs
   everything and posts nothing.
5. **When it finishes**, it has waited until this version and the stable
   link serve the new build, and on a first deploy until the short link
   exists (about 4 min, up to about 20). Give the user one link:
   **Share**, the short link (`https://<number><unit>.arweave.net/`, for
   example `https://393345755030k.arweave.net/`), or the linked name
   (`https://<name>.arweave.net/`) when there is one. It always serves the
   latest deploy and never changes. For a new process, add when reads
   start working: they answer 425 for about 20 min, so the app says
   "isn't confirmed yet" until then, and writes work once the process is
   mined (about 2 min).

   `node tools/pw.mjs links` prints every link for you: **Stable link**
   (`https://<base32(reference id)>.arweave.net/`, the same site at its
   own origin), **This version** (pinned to this build), llms.txt, and a
   process's id, Config and State. Give those only when the user asks,
   or the stable link when the short link isn't ready yet, with one line
   saying the share link follows (`node tools/pw.mjs links --short`
   waits for it and prints it). Never give `https://arweave.net/<id>`: it
   only redirects and carries no preview tags, so a shared post shows no
   card. `status` shows what is deployed.
6. **Record the share link in `CLAUDE.md`** when the deploy produced a
   new `reference.short` (the first deploy, or `--new-reference`): add,
   or replace, a `## Live` section at the end of the project's root
   `CLAUDE.md` with `deploy.json`'s values, the wallet as its first 6
   and last 7 characters:

   ```markdown
   ## Live

   - Share link: https://<reference.short>.arweave.net/ (always serves the latest deploy)
   - Deploy wallet: <first 6>…<last 7> (Gleam). Every deploy must be signed by this wallet.
   ```

   Later sessions then have both without reading `deploy.json`; the
   address is public. When asked for the app's link, give the Share
   link from there, or from `node tools/pw.mjs links`.
7. **Commit** `deploy.json` (and `CLAUDE.md` when step 6 changed it) as
   `chore: deploy`. `deploy.json` records what is live
   and is what later deploys compare against: `frontend` (this version's
   manifest), `reference` (the stable link: `id`, `authority`, `target`,
   `timestamp`, `url`, `sandbox`, and `short` once known), `name` (a
   linked Permaweb Name), `process`, `og`, `llms` and `history`.

## The stable link

Every front-end deploy publishes a new manifest with a new id, so each
version's own link is pinned to that version. The stable link is one
`reference@1.0` item, signed by the deploying wallet (its `authority`):
the first deploy creates it, and each later deploy moves it to the new
manifest with a free item. It is always on. arweave.net serves it three
ways, none of which change:

- `https://<offset><unit>.arweave.net/`: its position in the weave in
  short form, known once the item is in a block. The share link.
- `https://<base32(reference id)>.arweave.net/`: its own origin, so
  localStorage and IndexedDB carry over between versions.
- `https://arweave.net/<reference id>`: a redirect to the line above.

A deploy from a wallet other than `reference.authority` stops before
signing anything and names the wallet it needs. `deploy --new-reference`
starts a new stable link (and short link) signed by the current wallet;
the old one stays on its last version, and `deploy.json` keeps it in
`previousReferences`.

## Permaweb Names

`<name>.arweave.net` serves a name from arweave.net's namespace (one
fixed manifest of names). Nobody can add a name to it today: a user has
one only if they already hold it, or received it from its holder.
`permaweb-update` checks whether creating names has become possible.

- `node tools/pw.mjs name link <name> [--wallet <address>]` checks the
  name is in the namespace, finds its kind and holder, and records it in
  `deploy.json`. It refuses a name not in the namespace (and says new
  names can't be created today), and a name held by a wallet other than
  `--wallet` or `GLEAM_ADDRESS`. The name's holder must also be the
  stable link's authority: one deploy signs both. `name unlink` removes
  it; the name keeps pointing at the version it points at.
- Each front-end deploy then moves the name to the new manifest:
  - **reference name**: a free `reference@1.0` item, like the stable
    link's move.
  - **carrier name** (a `carrier@1.0` process holding one unit): an L1
    transaction to the process with `action: set`, about 0.21 AR the
    first time and about 0.000034 AR after. The plan shows the fee.
- A name points at the manifest, not at the stable link: arweave.net
  resolves one reference hop, so a reference aimed at another reference
  serves the inner item's own data, not the site.

## Redeploying

- **Front-end changes only**: `deploy` publishes a new site, moves the
  stable link (and a linked name) to it, and, with a process, sends
  `SetFrontend` with the new manifest and the stable link, so a build
  opened at its own id shows "a newer version is available" and links
  to the stable link. The short link and the stable link stay the same;
  each version's own id still serves that version forever.
- **Process code changed**: deployed code can't change. `deploy` refuses
  and explains; `deploy --new-process` creates a new process with empty
  state, and the old one stays readable at its id. Before that, tell the
  user the state does not carry over, and plan a migration if it matters
  (`permaweb-process`, references, "Upgrades"). Pause the old process
  first (`node tools/pw.mjs send Pause Reason="moved" --arweave`).
- `deploy.json`'s `history` keeps every earlier process.

## Live messages from the CLI

`node tools/pw.mjs send <Action> Key=Value --arweave` signs one message
with Gleam and posts it (about 0.000034 AR); `read <Read> --arweave` and
`state --arweave` are free. Only on the user's request.

## Rules

- Sign with Gleam, never with a key file. Never create, read, print or
  commit a wallet file.
- Posting is permanent and costs AR: plan first, every time.
- A message uses `Assign-To`, never the native `target` field (a new
  wallet fee of about 0.21 AR); the tools do this. The one exception is
  moving a carrier name: the carrier process reads only the native
  `target`, so that transaction carries it, and the plan shows its fee.
- arweave.net is a load-balanced pool and reads fail now and then: the
  tools retry; retry once more before concluding something is broken.
