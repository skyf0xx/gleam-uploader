// Where a build or a CLI command points: "local" is the devnode (tools/lib/devnode.mjs),
// "arweave" is the deployed process on arweave.net (deploy.json).
import { ADDR, PID as DEV_PID } from "./lua-sim.mjs";
import { hasProcess, loadApp, loadDeploy } from "./paths.mjs";

export const ARWEAVE = "https://arweave.net";
export const DEV_PORT = Number(process.env.PW_DEV_PORT ?? 8788);
export const DEV_NODE = `http://127.0.0.1:${DEV_PORT}`;
export const DEV_MODULE = "DevModule00000000000000000000000000000000000".slice(0, 43);
export const DEV_IDENTITIES = { alice: ADDR.alice, bob: ADDR.bob, carol: ADDR.carol, owner: ADDR.owner };

export function target(name = process.env.PW_TARGET ?? "local") {
  const app = loadApp();
  const base = { name, app: app.name, description: app.description ?? "" };
  if (!hasProcess(app)) return { ...base, node: ARWEAVE, pid: null, module: null, dev: false };
  if (name === "local") return { ...base, node: DEV_NODE, pid: DEV_PID, module: DEV_MODULE, dev: true };
  if (name !== "arweave") throw new Error(`unknown target ${name}: local or arweave`);
  // PW_PID/PW_MODULE: a deploy building against a process it signed moments ago.
  const p = process.env.PW_PID ? { pid: process.env.PW_PID, module: process.env.PW_MODULE } : loadDeploy().process;
  if (!p?.pid) throw new Error("no deployed process in deploy.json: deploy first (node tools/pw.mjs deploy)");
  return { ...base, node: ARWEAVE, pid: p.pid, module: p.module, dev: false };
}

export const readBase = (t) => (t.pid ? `${t.node}/${t.pid}~process@1.0/now/~lua@5.3a&module=${t.module}` : null);
