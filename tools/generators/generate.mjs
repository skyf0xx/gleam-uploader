// Generators: the app skeleton (shell layer) and one feature's process half
// (process layer) or UI half (ui layer). Existing files are never overwritten,
// so a generator is safe to run again; --force overwrites.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { at, halves, hasFrontend, hasProcess, KINDS, loadApp, onIndex, pascal, rel } from "../lib/paths.mjs";

const T = path.join(path.dirname(fileURLToPath(import.meta.url)), "templates");

// {{VAR}} substitution plus {{#flag}}…{{/flag}} and {{^flag}}…{{/flag}} sections.
export function render(text, vars, flags) {
  return text
    .replace(/\{\{([#^])(\w+)\}\}([\s\S]*?)\{\{\/\2\}\}/g, (_, mode, flag, body) => ((mode === "#") === !!flags[flag] ? body : ""))
    .replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}

function writer({ force, vars, flags }) {
  const written = [];
  const skipped = [];
  return {
    copy(from, to) {
      const dest = at(to);
      if (fs.existsSync(dest) && !force) return skipped.push(to);
      const src = fs.readFileSync(path.join(T, from));
      const binary = /\.(png|ico|webp)$/.test(from);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, binary ? src : render(src.toString("utf8"), vars, flags));
      written.push(to);
    },
    report() {
      for (const f of written) console.log(`  wrote  ${f}`);
      for (const f of skipped) console.log(`  kept   ${f} (exists; --force overwrites)`);
      return { written, skipped };
    },
  };
}

const initials = (name) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "A";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function newApp({ force = false } = {}) {
  const app = loadApp();
  const vars = { NAME: esc(app.name), DESCRIPTION: esc(app.description ?? ""), INITIALS: initials(app.name) };
  const flags = { process: hasProcess(app) };
  const w = writer({ force, vars, flags });
  if (hasProcess(app)) {
    w.copy("process/app.lua", "process/app.lua");
    w.copy("process/test/app.test.js", "process/test/app.test.js");
  }
  if (hasFrontend(app)) {
    w.copy("web/astro.config.mjs", "astro.config.mjs");
    for (const f of ["layouts/Base.astro", "pages/index.astro", "pages/404.astro", "styles/global.css", "lib/site.js", "lib/mounted.js", "lib/ui.jsx", "lib/schema.js"])
      w.copy(`web/src/${f}`, `src/${f}`);
    w.copy("web/public/sw.js", "public/sw.js");
    w.copy("web/src/components/Credit.astro", "src/components/Credit.astro");
    w.copy("web/public/favicon.svg", "public/favicon.svg");
    if (hasProcess(app)) {
      for (const f of ["aolua.js", "net.js", "query.js", "wallet.js", "process.js", "write.js", "snapshot.js"]) w.copy(`web/src/lib/${f}`, `src/lib/${f}`);
      for (const f of ["DevPanel.jsx", "NewerVersion.jsx"]) w.copy(`web/src/components/${f}`, `src/components/${f}`);
    }
  }
  return w.report();
}

export function newFeature(name, { force = false, only } = {}) {
  const app = loadApp();
  const f = app.features[name];
  const h = halves(app, name);
  const Feature = pascal(name);
  const vars = { NAME: esc(app.name), feature: name, Feature, TITLE: esc(f.title ?? Feature) };
  const flags = { process: h.process };
  const w = writer({ force, vars, flags });
  if (h.process && only !== "ui") {
    const kind = fs.existsSync(path.join(T, `process/features/${f.kind}.lua`)) ? f.kind : "process";
    w.copy(`process/features/${kind}.lua`, `process/features/${name}.lua`);
    w.copy(`process/test/${kind}.test.js`, `process/test/${name}.test.js`);
  }
  if (h.ui && only !== "process") {
    const dir = path.join(T, "web/features", f.kind);
    const index = onIndex(app, name);
    for (const file of fs.readdirSync(dir)) {
      if (file === "page.astro") {
        if (!index) w.copy(`web/features/${f.kind}/page.astro`, `src/pages/${name}.astro`);
      } else if (file === "index-section.astro") {
        if (index) w.copy(`web/features/${f.kind}/index-section.astro`, `src/features/${name}/Index.astro`);
      } else w.copy(`web/features/${f.kind}/${file}`, `src/features/${name}/${file.replace(/^Feature\b/, Feature)}`);
    }
  }
  const out = w.report();
  if (!out.written.length && !out.skipped.length) console.log(`  nothing to generate: ${name} has no ${only ?? ""} half in a ${app.shape} app (kind ${f.kind}: ${KINDS[f.kind].about})`);
  return out;
}

// Ship layer: one link per feature page into index.astro, at its
// "feature links" placeholder. Links already there are kept.
export function linkFeatures() {
  const app = loadApp();
  const file = at("src/pages/index.astro");
  if (!hasFrontend(app) || !fs.existsSync(file)) return console.log("  n/a: no index page");
  let index = fs.readFileSync(file, "utf8");
  const mark = index.match(/^([ \t]*)<!-- feature links[^>]*-->/m);
  const missing = Object.keys(app.features).filter((n) => halves(app, n).ui && !onIndex(app, n) && !new RegExp(`href="(\\./)?${n}(\\.html)?"`).test(index));
  if (!missing.length) return console.log("  index.astro links every feature page");
  if (!mark) return console.log(`  index.astro has no "feature links" placeholder; link these by hand: ${missing.join(", ")}`);
  const lines = missing.map((n) => `${mark[1]}<li><a href="${n}">${esc(app.features[n].title ?? pascal(n))}</a></li>`);
  index = index.replace(mark[0], [...lines, mark[0]].join("\n"));
  fs.writeFileSync(file, index);
  for (const n of missing) console.log(`  linked ${n}`);
}

export const relPath = rel;
