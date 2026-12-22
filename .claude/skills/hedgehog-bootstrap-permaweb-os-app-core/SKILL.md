---
name: hedgehog-bootstrap-permaweb-os-app-core
description: Use once, at the start of a new Hedgehog project on the permaweb-os-app core, to land the permaweb app workspace (tools, devnode, generators, checks, `core.yaml`) and prove its toolchain runs. The `bootstrap` agent's only move on this core; invoked by `planner` after Confirm & Lock.
---

# Hedgehog bootstrap: permaweb-os-app core

Lands this package's `workspace/` (`tools/`, `package.json` and its
lockfile, `vitest.config.mjs`, `core.yaml`) and proves the toolchain
runs. The app itself (`process/`, `src/`) starts empty: the generators
write it in The Loop, from `app.json`. No per-project decisions; the
workspace is the same on every project.

## Steps

1. **Stop if it already ran.** `core.yaml` at the repo root, or a
   `chore: workspace` commit, means the workspace landed. Something wrong
   with it is a Correction Protocol case (`hedgehog-permaweb-loop`), not
   a re-copy.
2. **Land the workspace.** `init --permaweb-os-app` already copied it. On
   a project that reached this core through `planner`, run `hedgehog core
   install permaweb-os-app`: it copies `workspace/` and fills this core's
   section into root `CLAUDE.md`.
3. **Confirm Node 24 or newer** (`node --version`; Astro 7 needs it) and
   pnpm (`pnpm --version`; `corepack enable` provides it). If Node is
   older, stop and tell the user to install Node 24 (for example `nvm
   install 24`).
4. **Install**: `pnpm install`. About a minute on a cold cache.
5. **Prove the toolchain**: `node tools/pw.mjs doctor` checks Node, the
   installed packages and local Lua, and ends `pass  doctor`. A failure in a clean copy is
   a defect in this package's `workspace/`: stop, report exactly what
   failed, and draft a Hedgehog issue (`hedgehog-permaweb-loop`, "Filing
   issues as you build"). Never patch the project's copy around it.
6. **Raise the deploy prerequisite now**, in one line: deploying later
   needs the Gleam wallet browser extension
   (`https://gleamwallet.app/download`), and a backend or full app
   needs a small AR balance in it (about 0.003 AR for the first deploy).
   A frontend-only app deploys free. Not needed until the user asks to
   deploy.
7. **Commit** `chore: workspace` if `git status` shows the landed files
   (`node_modules/` is ignored). On an `init --permaweb-os-app` project
   they are already in `chore: install Hedgehog`, and this step is a
   no-op.

## Constraints

- Run once per project, as `bootstrap`'s only move.
- Never run a generator or write under `process/` or `src/` here.
- Never create a wallet or key file.
