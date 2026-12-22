#!/usr/bin/env node
// pw: the permaweb app workspace CLI. Run from the project root; `pnpm pw …` works too.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { bundle } from "./lib/bundle.mjs";
import { check, CheckError } from "./lib/checks.mjs";
import { deploy, links, remoteCheck } from "./lib/deploy.mjs";
import { resolveName } from "./lib/names.mjs";
import { startGleamSession } from "./lib/gleam-sign.mjs";
import { llms } from "./lib/llms.mjs";
import { DEFAULT_CREDIT, FEATURE_NAME, halves, hasFrontend, INDEX_KINDS, hasProcess, KINDS, loadApp, loadDeploy, ROOT, saveApp, saveDeploy, SHAPES } from "./lib/paths.mjs";
import { client } from "./lib/process-client.mjs";
import { DEV_IDENTITIES, target } from "./lib/target.mjs";
import { linkFeatures, newApp, newFeature } from "./generators/generate.mjs";

const HELP = `pw: build, test and deploy a permaweb app

Planning (writes app.json; run at intake)
  app --shape frontend|backend|full --name <name> [--description <text>]
  feature add <name> --kind <kind> [--title <text>] [--no-process] [--on-index]
      --on-index: a page or local feature renders as a section of the landing page, with no page of its own
      kinds:${Object.entries(KINDS).map(([k, v]) => `\n        ${k.padEnd(8)} ${v.about}`).join("")}
  feature list
  credit on | off | "<text>"      the landing page's small credit (default: "${DEFAULT_CREDIT}")

Setup
  doctor                          Node, installed packages and local Lua

Generators (each layer runs its own; existing files are kept, --force overwrites)
  new-app                         shell: process/app.lua and/or the Astro site
  new-feature <name> [--process|--ui]
  link-features                   ship: link every feature page from the index

Checks (core.yaml's verify commands)
  check shell | process <f> | ui <f> | ship
  test [path]                     vitest
  bundle [--out <file>]           the process as one Lua module

Local
  dev [--mode instant|quick|realistic] [--no-web]   devnode + astro dev
  read <Read> [k=v …] [--arweave]                   a read on the devnode (or the deployed process)
  send <Action> [k=v …] [--as alice|bob|carol|owner] [--arweave]   a message (Gleam-signed with --arweave)
  state [--arweave]

Deploy (signs with the Gleam wallet; the only step that spends AR)
  remote-check                    run the bundle on arweave.net's lua@5.3a, free
  deploy --plan                   what deploy would do and cost; signs nothing
  deploy [--dry] [--new-process] [--new-reference]
      the front end also creates (first deploy) or moves the stable link; --new-reference starts another one
  links [--short]                 the live links from deploy.json; --short waits for the stable link's short form
  name link <name> [--wallet <address>]   move a Permaweb Name you hold to each new version on deploy
  name unlink
  status
`;

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, v && !v.startsWith("--") ? 2 : 1);
  return v && !v.startsWith("--") ? v : true;
};
const pairs = (list) =>
  Object.fromEntries(
    list.map((a) => {
      const i = a.indexOf("=");
      if (i < 1) throw new Error(`expected Key=Value, got "${a}" (in zsh, pass each Key=Value as its own argument)`);
      return [a.slice(0, i), a.slice(i + 1)];
    }),
  );
const print = (v) => console.log(JSON.stringify(v, null, 2));

async function main() {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "app": {
      const shape = flag("shape"), name = flag("name"), description = flag("description");
      if (!SHAPES.includes(shape) || typeof name !== "string") throw new Error("usage: pw app --shape frontend|backend|full --name <name> [--description <text>]");
      const prev = loadApp({ required: false });
      saveApp({ name, description: typeof description === "string" ? description : prev?.description ?? "", shape, credit: prev?.credit ?? true, features: prev?.features ?? {} });
      return console.log(`app.json: ${name} (${shape})`);
    }
    case "credit": {
      const app = loadApp();
      const v = rest.join(" ").trim();
      if (!v) return console.log(`credit: ${app.credit === false ? "off" : typeof app.credit === "string" ? `"${app.credit}"` : `on ("${DEFAULT_CREDIT}")`}`);
      app.credit = v === "on" ? true : v === "off" ? false : v;
      saveApp(app);
      return console.log(`app.json credit: ${v === "off" ? "off: the landing page shows no credit" : `"${v === "on" ? DEFAULT_CREDIT : v}"`}. Rebuild to see it.`);
    }
    case "feature": {
      const app = loadApp();
      if (rest[0] === "list") {
        console.log(`${app.name} (${app.shape})`);
        for (const [n, f] of Object.entries(app.features)) {
          const h = halves(app, n);
          const layers = `process ${h.process ? "builds" : "no-op"} · ui ${h.ui ? (f.index ? "builds on /" : "builds") : "no-op"}`;
          console.log(`  ${n.padEnd(16)} ${f.kind.padEnd(8)} ${layers.padEnd(30)} ${f.title ?? ""}`);
        }
        return;
      }
      if (rest[0] !== "add") throw new Error("usage: pw feature add <name> --kind <kind> [--title <text>] | pw feature list");
      const kind = flag("kind"), title = flag("title"), noProcess = flag("no-process"), index = flag("on-index");
      const name = argv[2];
      if (!FEATURE_NAME.test(name ?? "")) throw new Error("feature names are snake_case: guest_book");
      if (!KINDS[kind]) throw new Error(`--kind: ${Object.keys(KINDS).join(", ")}`);
      if (KINDS[kind].process === true && !hasProcess(app)) throw new Error(`kind ${kind} needs a process; this app is ${app.shape}`);
      if (!KINDS[kind].ui && !hasProcess(app)) throw new Error(`kind ${kind} has no UI; this app is ${app.shape}`);
      if (KINDS[kind].ui && !KINDS[kind].process && !hasFrontend(app)) throw new Error(`kind ${kind} is UI only; this app is ${app.shape}`);
      if (index && !INDEX_KINDS.includes(kind)) throw new Error(`--on-index: only ${INDEX_KINDS.join(" and ")} features render on the landing page`);
      if (index && !hasFrontend(app)) throw new Error(`--on-index: this app is ${app.shape} and has no landing page`);
      app.features[name] = { kind, title: typeof title === "string" ? title : name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), ...(noProcess ? { process: false } : {}), ...(index ? { index: true } : {}) };
      saveApp(app);
      return console.log(`app.json: feature ${name} (${kind})`);
    }
    case "new-app":
      return newApp({ force: !!flag("force") });
    case "new-feature": {
      const only = flag("process") ? "process" : flag("ui") ? "ui" : undefined;
      return newFeature(argv[1], { force: !!flag("force"), only });
    }
    case "doctor":
      return doctor();
    case "link-features":
      return linkFeatures();
    case "check":
      return check(rest[0], rest[1]);
    case "test":
      return run("vitest", ["run", ...rest]);
    case "bundle": {
      const out = flag("out");
      const b = bundle({ name: loadApp().name });
      if (b.problems.length) throw new Error(b.problems.join("\n"));
      if (typeof out === "string") fs.writeFileSync(out, b.code);
      else process.stdout.write(b.code);
      return;
    }
    case "llms":
      return process.stdout.write(llms(target(flag("arweave") ? "arweave" : "local")));
    case "dev":
      return dev({ mode: flag("mode"), web: !flag("no-web") });
    case "read":
    case "send":
    case "state":
      return processCommand(cmd);
    case "remote-check": {
      const b = bundle({ name: loadApp().name });
      if (b.problems.length) throw new Error(b.problems.join("\n"));
      return remoteCheck(b.code);
    }
    case "deploy":
      return deploy({ planOnly: !!flag("plan"), dry: !!flag("dry") || !!process.env.DRY, newProcess: !!flag("new-process"), newReference: !!flag("new-reference"), skipCheck: !!flag("skip-check") });
    case "links":
      return links(loadDeploy(), { shortWait: flag("short") ? 60 : 0 });
    case "name": {
      const [sub, name] = rest;
      const d = loadDeploy();
      if (sub === "unlink") {
        if (!d.name) return console.log("No name is linked.");
        const { name: gone, ...keep } = d;
        saveDeploy(keep);
        return console.log(`Unlinked ${gone.name}: later deploys leave it pointing where it points now (${gone.target ?? "unchanged"}).`);
      }
      if (sub !== "link" || !name) throw new Error("usage: name link <name> [--wallet <address>] | name unlink");
      if (!hasFrontend(loadApp())) throw new Error("a name serves a front end, and this app has none");
      const wallet = flag("wallet") ?? process.env.GLEAM_ADDRESS;
      const n = await resolveName(name, { wallet });
      if (d.reference && d.reference.authority !== n.holder)
        throw new Error(`${name} is held by ${n.holder}, but the stable link is moved by ${d.reference.authority}: one wallet signs both, so link a name that wallet holds.`);
      saveDeploy({ ...d, name: { name, kind: n.kind, id: n.id, holder: n.holder, target: n.value } });
      console.log(`Linked ${name}.arweave.net (${n.kind} ${n.id}, held by ${n.holder}).`);
      if (!wallet) console.log(`  Deploys must be signed by ${n.holder}; the signing page refuses any other wallet.`);
      console.log(`  Every front-end deploy points it at the new version${n.kind === "carrier" ? " with an L1 transaction to its carrier process (deploy --plan shows the fee)" : ", free"}. Commit deploy.json.`);
      return;
    }
    case "status": {
      const app = loadApp();
      const d = loadDeploy();
      console.log(`${app.name} (${app.shape})`);
      for (const [n, f] of Object.entries(app.features)) console.log(`  ${n} (${f.kind})`);
      if (!d.process && !d.frontend && !d.llms) return console.log("Not deployed. Run node tools/pw.mjs deploy --plan to see what a deploy does.");
      await links(d);
      if (d.process) {
        const c = client(target("arweave"));
        const slot = await c.slot().catch((e) => e.message);
        console.log(`  Current slot: ${slot}`);
      }
      return;
    }
    case undefined:
    case "help":
    case "--help":
      return console.log(HELP);
    default:
      throw new Error(`unknown command ${cmd}\n\n${HELP}`);
  }
}

function run(bin, args, env = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(`${ROOT}/node_modules/.bin/${bin}`, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env } });
    p.on("exit", (code) => (code ? reject(new Error(`${bin} exited ${code}`)) : resolve()));
  });
}

// Proves the toolchain on a fresh workspace: Node, the installed packages, local Lua.
async function doctor() {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 24) throw new Error(`Node ${process.versions.node}: this workspace needs Node 24 or newer (Astro 7)`);
  console.log(`  ok    Node ${process.versions.node}`);
  for (const bin of ["astro", "vitest"]) {
    if (!fs.existsSync(`${ROOT}/node_modules/.bin/${bin}`)) throw new Error(`${bin} is not installed: run pnpm install`);
  }
  console.log("  ok    astro and vitest installed");
  const { createSim } = await import("./lib/lua-sim.mjs");
  const lua = (f) => fs.readFileSync(new URL(`./lua/${f}`, import.meta.url), "utf8");
  const sim = await createSim({ code: [lua("prelude.lua"), "Reads.Ping = function() return { ok = true } end", lua("runtime.lua")].join("\n") });
  const r = await sim.read("Ping");
  sim.close?.();
  if (r?.ok !== true) throw new Error(`local Lua returned ${JSON.stringify(r)}`);
  console.log("  ok    local Lua (wasmoon) runs a process");
  console.log("pass  doctor");
}

async function dev({ mode, web }) {
  const app = loadApp();
  const children = [];
  let node;
  if (hasProcess(app)) {
    const { startDevnode } = await import("./lib/devnode.mjs");
    node = await startDevnode({ mode: typeof mode === "string" ? mode : undefined });
    const panel = hasFrontend(app) && web;
    console.log(`  You are "alice" by default.${panel ? " Switch identity, chain speed and mine blocks in the page's dev panel, or" : ""}`);
    console.log(`  from a terminal: node tools/pw.mjs send <Action> Key=Value --as bob · read <Read> · state`);
  }
  if (hasFrontend(app) && web) {
    const p = spawn(`${ROOT}/node_modules/.bin/astro`, ["dev"], { cwd: ROOT, stdio: "inherit", env: { ...process.env, PW_TARGET: "local" } });
    children.push(p);
  }
  // Under an agent, astro dev runs as a background server; stop it either way.
  const stop = () => {
    node?.close();
    children.forEach((c) => c.kill());
    if (children.length) spawn(`${ROOT}/node_modules/.bin/astro`, ["dev", "stop"], { cwd: ROOT, stdio: "ignore" }).on("exit", () => process.exit(0));
    else process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  await new Promise(() => {});
}

async function processCommand(cmd) {
  const remote = !!flag("arweave");
  const as = flag("as");
  const t = target(remote ? "arweave" : "local");
  const c = client(t);
  const [, name, ...kv] = argv;
  if (cmd === "state") return print(await c.confirmed());
  if (/[\s=]/.test(name ?? "")) throw new Error(`"${name}" contains a space or "=": pass the action and each Key=Value as separate arguments`);
  if (cmd === "read") return print(await c.read(name, pairs(kv)));
  if (!remote) {
    if (as && !DEV_IDENTITIES[as]) throw new Error(`--as: ${Object.keys(DEV_IDENTITIES).join(", ")}`);
    return print(await c.send(name, pairs(kv), { as: as ?? "alice" }));
  }
  const gleam = await startGleamSession({ expect: process.env.GLEAM_ADDRESS, open: !process.env.NO_OPEN, label: `Send ${name}`, after: "The message posts on its own.", total: 1 });
  try {
    const r = await c.send(name, pairs(kv), { gleam });
    print(r);
    console.error("Optimistic state in about 10 s; confirmed in about 20 min (sometimes 45).");
  } finally {
    gleam.close();
  }
}

main().catch((e) => {
  console.error(e instanceof CheckError ? `fail  ${e.message}` : e.message);
  process.exitCode = 1;
});
