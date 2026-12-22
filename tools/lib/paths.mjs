// Project paths and the two committed records: app.json (what the app is,
// written at planning intake) and deploy.json (what is live, written by deploy).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const TOOLS = path.join(ROOT, "tools");
export const at = (...p) => path.join(ROOT, ...p);
export const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");

export const SHAPES = ["frontend", "backend", "full"];
export const KINDS = {
  records: { process: true, ui: true, about: "records with an owner and a version: add, edit, delete, a paged list" },
  game: { process: "optional", ui: true, about: "a canvas game with seeded rules; with a process, a verified leaderboard that replays moves" },
  page: { process: false, ui: true, about: "a static page: content, docs, an explainer" },
  local: { process: false, ui: true, about: "an interactive tool whose data stays in the browser (persisted store)" },
  process: { process: true, ui: false, about: "process handlers and reads only, starting blank" },
};

// Kinds whose UI can render as a section of the landing page instead of a page of its own.
export const INDEX_KINDS = ["page", "local"];

// The landing page's credit when app.json "credit" is true (src/components/Credit.astro carries the same text).
export const DEFAULT_CREDIT = "Built and published with Gleam Build Factory";
export const creditText = (app) => (app.credit === false ? null : typeof app.credit === "string" && app.credit.trim() ? app.credit.trim() : DEFAULT_CREDIT);

export const hasProcess = (app) => app.shape !== "frontend";
export const hasFrontend = (app) => app.shape !== "backend";

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    if (fallback !== undefined && e.code === "ENOENT") return fallback;
    throw e;
  }
}
export const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
};

export function loadApp({ required = true } = {}) {
  const app = readJson(at("app.json"), null);
  if (!app) {
    if (required) throw new Error("no app.json: run planning intake first (node tools/pw.mjs app --shape <frontend|backend|full> --name <name>)");
    return null;
  }
  if (!SHAPES.includes(app.shape)) throw new Error(`app.json: shape must be one of ${SHAPES.join(", ")}`);
  app.features ??= {};
  return app;
}
export const saveApp = (app) => writeJson(at("app.json"), app);
export const loadDeploy = () => readJson(at("deploy.json"), {});
export const saveDeploy = (d) => writeJson(at("deploy.json"), d);

// Feature names are snake_case: guest_book -> GuestBook (Lua action prefix and component name).
export const FEATURE_NAME = /^[a-z][a-z0-9_]*$/;
export const pascal = (s) => s.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join("");

// Whether a feature has a process half / a UI half in this app.
export function halves(app, name) {
  const f = app.features[name];
  if (!f) throw new Error(`feature ${name} is not in app.json (node tools/pw.mjs feature add ${name} --kind <kind>)`);
  const k = KINDS[f.kind];
  return {
    process: hasProcess(app) && (k.process === true || (k.process === "optional" && f.process !== false)),
    ui: hasFrontend(app) && k.ui,
  };
}

// True when the feature renders on src/pages/index.astro (src/features/<name>/Index.astro)
// rather than as src/pages/<name>.astro.
export const onIndex = (app, name) => app.features[name]?.index === true;
