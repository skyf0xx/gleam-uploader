---
name: permaweb-update
description: Use on the permaweb-os-app core when the user asks whether the permaweb has changed, "can we do X yet", "check for updates", or before planning an app that needs something listed as not possible today (process-to-process messages, timestamps, faster confirmation, creating a new Permaweb Name). Checks whether HyperBEAM and arweave.net have lifted a limit this core designs around, confirms it live, and raises the change as a Hedgehog issue.
---

# Permaweb update check

The target is **arweave.net** running public HyperBEAM
(`permaweb/HyperBEAM`). Other operators' nodes run their own builds and
say nothing about arweave.net: don't check them.

## 1. Static signals (free)

```sh
for pr in 1101 1144 857; do gh pr view $pr -R permaweb/HyperBEAM --json number,title,state,mergedAt; done
gh pr list -R permaweb/HyperBEAM --state all --search "arweave-scheduler OR push OR timestamp OR confirmation" --limit 20
gh pr list -R permaweb/HyperBEAM --state all --search "name-token OR namespace OR name registry" --limit 20
gh api repos/permaweb/HyperBEAM/branches --paginate --jq '.[].name' | grep -i 'name-token'
curl -s -H 'accept: application/json' https://arweave.net/~meta@1.0/info/name-resolvers
```

| Signal | Baseline (this core's release) | When it flips |
|---|---|---|
| PR #1101, push between arweave-scheduler processes | open | Process-to-process messages may work |
| PR #1144, block timestamps | open | Assignments may carry a time |
| PR #857, scheduling from the mempool | closed | Reopened or a successor: faster confirmation |
| `name-token` PRs and branches, a namespace or registry change | six branches (`feat/name-token`, `impr/name-token`, …), no PR titled for names | A PR or merge: new Permaweb Names may become possible to create |
| The last entry of `~meta@1.0/info/name-resolvers` (free) | `fQXYPE9MAcfI1wV2CwJ3sJIhgT9btBOlYFOKFDGhAs0~manifest@1.0` | A different namespace or a registry device: check how names are created now |

A new PR can replace any of these; read the list for successors. **A
merged PR is not enough**: arweave.net must run it. Confirm live before
telling the user anything works.

## 2. Live probes (only when a signal flipped, or when asked)

Use a process the user already deployed (`deploy.json`), or one deployed
for the probe. Each message costs about 0.000034 AR and is signed by the
user through Gleam (`node tools/pw.mjs send … --arweave`): describe the
probe and its cost, and ask first.

- **Timestamps (free)**: read the latest assignment and list its keys:
  `curl -s -H 'accept: application/json' -H 'require-codec: application/json' -H 'accept-bundle: true' "https://arweave.net/<pid>~process@1.0/schedule&from=<n>&to=<n>"`
  with `<n>` from `…/slot/current`. Baseline keys: `block-height`,
  `block-index`, `body`, `data-protocol`, `epoch` (always 0), `path`,
  `process`, `slot`, `type`, `variant`. A new time key means #1144 is
  live; then check the runtime sees it as `assignment.<key>`.
- **Confirmation depth (one message)**: send one, note `slot/current`
  before, and time how long until the slot appears. Baseline: about 18
  min.
- **Process-to-process (one message)**: a handler that calls
  `ctx.send({ Target = <pid2>, Action = "Ping" })`; send it, wait for the
  slot, then check whether the second process got a new slot from the
  first. Baseline: never delivered.

## 3. Record the result

- If nothing changed, say so in one line with the date. Spend no AR.
- When a probe passes, tell the user what changed, what was verified
  live, and what it unlocks, with dates. Then draft a Hedgehog issue
  (`hedgehog-permaweb-loop`, "Filing issues as you build"; the body names
  `skyf0xx/hedgehog-core-permaweb-os-app`) to update this core: the "Not
  possible today" list in `hedgehog-permaweb-loop`, the node rules in
  `permaweb-process`, the v0.1 limits in `CLAUDE.core.md`, the timings in
  `permaweb-deploy`, and this skill's baselines. A name-creation change
  also touches `permaweb-deploy`, "Permaweb Names", and
  `tools/lib/names.mjs`.
