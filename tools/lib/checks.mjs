// The checks behind core.yaml's verify commands: `pw check <layer> [feature]`.
// A layer that doesn't apply to the app's shape (the process layer of a
// front-end-only app, the ui layer of a back-end-only one) passes as n/a.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { bundle, definitions } from "./bundle.mjs";
import { llms } from "./llms.mjs";
import { at, creditText, halves, hasFrontend, hasProcess, KINDS, loadApp, onIndex, ROOT, SHAPES } from "./paths.mjs";
import { target } from "./target.mjs";

export class CheckError extends Error {}
const fail = (msg) => {
  throw new CheckError(msg);
};
const ok = (msg) => console.log(`  ok    ${msg}`);
const warn = (msg) => console.log(`  warn  ${msg}`);
const bin = (name) => path.join(ROOT, "node_modules/.bin", name);

function run(cmd, args, env = {}) {
  try {
    execFileSync(cmd, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env } });
  } catch {
    fail(`${path.basename(cmd)} ${args.join(" ")} failed (output above)`);
  }
}

const vitest = (...paths) => run(bin("vitest"), ["run", ...paths]);
export const build = (t = "local") => run(bin("astro"), ["build"], { PW_TARGET: t });

const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function hasRealTest(file) {
  const src = fs.readFileSync(file, "utf8");
  return /\b(it|test)\s*\(/.test(src.replace(/\b(it|test)\.todo\s*\(/g, ""));
}

function checkDocs(file) {
  const defs = definitions(fs.readFileSync(at(file), "utf8"), file);
  const missing = defs.filter((d) => !d.doc || (d.kind === "write" ? !d.tags : !d.params));
  if (missing.length)
    fail(`undocumented in ${file} (each needs "--- <what it does>" and "--- @tags …" for a write or "--- @params …" for a read, "none" if empty; llms.txt is built from them):\n    ${missing.map((d) => `${d.kind === "write" ? "Handlers" : "Reads"}.${d.name} (line ${d.line})`).join("\n    ")}`);
  ok(`${file}: ${defs.length} handler(s) and read(s) documented`);
  return defs;
}

function checkBundle(app) {
  const b = bundle({ name: app.name });
  if (b.problems.length) fail(`process bundle:\n    ${b.problems.join("\n    ")}`);
  ok(`bundle ${b.sha}: ${b.files.length} file(s), ${b.code.length} bytes`);
  return b;
}

function brotli(file) {
  return zlib.brotliCompressSync(fs.readFileSync(file), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).byteLength;
}

// JS a page loads before any interaction: its module scripts, island
// components and renderers, and their static imports (not import()).
export function firstLoad(htmlFile) {
  const dist = path.dirname(htmlFile);
  const html = fs.readFileSync(htmlFile, "utf8");
  const start = [...html.matchAll(/(?:src|component-url|renderer-url|href)="\.?\/?(_astro\/[^"]+\.js)"/g)].map((m) => m[1]);
  const seen = new Set();
  const visit = (f) => {
    if (seen.has(f) || !fs.existsSync(path.join(dist, f))) return;
    seen.add(f);
    const src = fs.readFileSync(path.join(dist, f), "utf8");
    for (const m of src.matchAll(/(?:import|export)\s*(?:[^"'()]*?from\s*)?["'](\.\/[^"']+\.js)["']/g)) visit(path.posix.join(path.posix.dirname(f), m[1]));
  };
  start.forEach(visit);
  return { files: [...seen], bytes: [...seen].reduce((n, f) => n + brotli(path.join(dist, f)), 0) };
}

function checkDist(app) {
  const dist = at("dist");
  const pages = fs.readdirSync(dist).filter((f) => f.endsWith(".html"));
  for (const p of pages) {
    const html = fs.readFileSync(path.join(dist, p), "utf8");
    if (!/http-equiv="Content-Security-Policy"/.test(html)) fail(`dist/${p} has no CSP meta tag`);
    if (!/<base|document\.createElement\("base"\)/.test(html)) fail(`dist/${p} lacks the sandbox/base head script (src/layouts/Base.astro)`);
  }
  ok(`${pages.length} page(s): CSP and the head script on each`);
  for (const p of pages.filter((p) => p !== "404.html")) {
    const { bytes, files } = firstLoad(path.join(dist, p));
    const kb = (bytes / 1000).toFixed(1);
    if (bytes > 150_000) fail(`dist/${p}: ${kb} KB of JS (brotli) on first load; the budget is about 100 KB. Load heavy parts with import() on use.`);
    if (bytes > 100_000) warn(`dist/${p}: ${kb} KB of JS on first load (budget about 100 KB; arweave.net sends no cache headers)`);
    else ok(`dist/${p}: ${kb} KB of JS on first load (${files.length} file(s))`);
  }
  const big = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : big.push(path.join(d, e.name))));
  walk(dist);
  const paid = big.filter((f) => (/\.(m?js|css|wasm)$/.test(f) ? brotli(f) : fs.statSync(f).size) > 100_000);
  for (const f of paid.filter((f) => path.basename(f) !== "llms.txt")) warn(`${path.relative(ROOT, f)} is over 100 KB stored: it publishes on L1 (about 0.003 AR) instead of free`);
  if (!fs.existsSync(path.join(dist, "llms.txt"))) fail("dist/llms.txt missing");
  const llmsBytes = fs.statSync(path.join(dist, "llms.txt")).size;
  if (llmsBytes > 100_000) warn(`dist/llms.txt is ${Math.round(llmsBytes / 1000)} KB: over 100 KB it publishes on L1 (about 0.003 AR) instead of free; trim llms.md`);
  const sw = path.join(dist, "sw.js");
  if (fs.existsSync(sw) && fs.readFileSync(sw, "utf8").includes("/* PRECACHE */")) fail("dist/sw.js precache list was not filled");
  if (fs.existsSync(sw) && fs.readFileSync(sw, "utf8").includes("/* BUILD */")) fail("dist/sw.js build id was not filled");
  // A stylesheet inside _astro/ must never reference ./_astro/ (a nested
  // path that 404s: _astro/_astro/<file>). The permaweb build hook rewrites
  // those URLs; this is the guard that the rewrite did not miss one.
  const assetsDir = path.join(dist, "_astro");
  if (fs.existsSync(assetsDir)) {
    const css = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".css"));
    const nested = css.filter((f) => /\.\/_astro\//.test(fs.readFileSync(path.join(assetsDir, f), "utf8")));
    if (nested.length) fail(`dist/_astro CSS has nested ./_astro/ URLs (${nested.join(", ")}); rewrite them to ./`);
    ok(`${css.length} CSS asset(s): no nested ./_astro/ URLs`);
  }
  return pages;
}

const layers = {
  shell() {
    const app = loadApp();
    if (!app.name) fail("app.json: name is required");
    ok(`app.json: ${app.name} (${app.shape})`);
    if (hasProcess(app)) {
      checkBundle(app);
      checkDocs("process/app.lua");
      vitest("process/test/app.test.js");
    }
    if (hasFrontend(app)) {
      build();
      checkDist(app);
    }
  },

  process(name) {
    const app = loadApp();
    if (!name) fail("usage: pw check process <feature>");
    if (!halves(app, name).process) return ok(`n/a: ${name} has no process half (${app.shape} app, kind ${app.features[name].kind})`);
    const file = `process/features/${name}.lua`;
    const test = `process/test/${name}.test.js`;
    if (!fs.existsSync(at(file))) fail(`${file} missing: run node tools/pw.mjs new-feature ${name} --process`);
    if (!fs.existsSync(at(test)) || !hasRealTest(at(test))) fail(`${test} needs at least one real test`);
    checkBundle(app);
    checkDocs(file);
    vitest(test);
  },

  ui(name) {
    const app = loadApp();
    if (!name) fail("usage: pw check ui <feature>");
    if (!halves(app, name).ui) return ok(`n/a: ${name} has no UI half (${app.shape} app, kind ${app.features[name].kind})`);
    const index = onIndex(app, name);
    const page = index ? `src/features/${name}/Index.astro` : `src/pages/${name}.astro`;
    if (!fs.existsSync(at(page))) fail(`${page} missing: run node tools/pw.mjs new-feature ${name} --ui`);
    const dir = at("src/features", name);
    const tests = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.test\.(js|jsx)$/.test(f)) : [];
    if (app.features[name].kind !== "page") {
      if (!tests.some((f) => hasRealTest(path.join(dir, f)))) fail(`src/features/${name}/ needs at least one real test`);
      vitest(`src/features/${name}`);
    }
    build();
    let html = fs.readFileSync(at("dist", index ? "index.html" : `${name}.html`), "utf8");
    let where = `dist/${name}.html`;
    if (index) {
      html = section(html, name);
      if (html === null) fail(`dist/index.html doesn't render ${name}: ${page} must wrap its content in <section data-feature="${name}">, and src/pages/index.astro must render the --on-index features`);
      where = `dist/index.html, section ${name}`;
    }
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (text.length < 40) fail(`${where} has almost no text: put real content in the HTML, not only in an island`);
    ok(`${where}: ${text.length} characters of readable text`);
  },

  ship() {
    const app = loadApp();
    if (!SHAPES.includes(app.shape)) fail("app.json shape");
    const names = Object.keys(app.features);
    if (!names.length) fail("app.json has no features");
    for (const n of names) {
      const h = halves(app, n);
      if (!KINDS[app.features[n].kind]) fail(`${n}: unknown kind ${app.features[n].kind}`);
      if (h.process && !fs.existsSync(at(`process/features/${n}.lua`))) fail(`${n}: process half missing`);
      const page = onIndex(app, n) ? `src/features/${n}/Index.astro` : `src/pages/${n}.astro`;
      if (h.ui && !fs.existsSync(at(page))) fail(`${n}: ${page} missing`);
    }
    ok(`${names.length} feature(s) present: ${names.join(", ")}`);
    if (hasProcess(app)) {
      checkBundle(app);
      for (const f of ["process/app.lua", ...fs.readdirSync(at("process/features")).map((f) => `process/features/${f}`)]) checkDocs(f);
    }
    // Each layer's check already required its tests; an app of static pages has none.
    vitest("--passWithNoTests");
    if (hasFrontend(app)) {
      checkShareImage(app);
      build();
      checkDist(app);
      const index = fs.readFileSync(at("dist/index.html"), "utf8");
      const unlinked = names.filter((n) => halves(app, n).ui && !onIndex(app, n) && !new RegExp(`href="(\\./)?${escapeRegExp(n)}(\\.html)?"`).test(index));
      if (unlinked.length) fail(`index.html doesn't link to: ${unlinked.join(", ")} (add them to src/pages/index.astro)`);
      ok("index.html links to every feature page; --on-index features render on it");
      const credit = index.match(/<(\w+)\b[^>]*\bdata-credit\b[^>]*>([\s\S]*?)<\/\1>/);
      if (app.credit === false && credit) fail('app.json has "credit": false, but index.html still renders the credit (data-credit): remove <Credit /> or the element');
      if (credit && /<(img|script|iframe|picture|object|embed|link)\b/i.test(credit[2])) fail("the credit makes no request and runs no script: text and inline SVG only (skills/permaweb-frontend, \"The credit\")");
      if (credit) ok(`credit: "${creditText(app)}" (node tools/pw.mjs credit off removes it)`);
    } else {
      fs.mkdirSync(at("dist"), { recursive: true });
      fs.writeFileSync(at("dist/llms.txt"), llms(target("local")));
      ok("dist/llms.txt generated (published on deploy so other front ends and agents can use the process)");
    }
  },
};

// A share image added after launch takes a redeploy at a new id, so the first
// shared link would carry no preview: ship requires it.
function checkShareImage(app) {
  const file = at("og/og.png");
  if (!fs.existsSync(file)) fail("og/og.png missing: make a 1200×630 PNG share image that matches the site (skills/permaweb-frontend, references/games-and-media.md, \"Icons and share previews\")");
  const png = fs.readFileSync(file);
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47 || png.toString("latin1", 12, 16) !== "IHDR") fail("og/og.png is not a PNG");
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  if (w !== 1200 || h !== 630) fail(`og/og.png is ${w}×${h}: share cards expect 1200×630`);
  if (png.length > 100_000) warn(`og/og.png is ${Math.round(png.length / 1000)} KB: over 100 KB it publishes on L1 (about 0.003 AR) instead of free; compress it to stay free`);
  ok(`og/og.png: 1200×630, ${Math.round(png.length / 1000)} KB`);
  if (!app.description?.trim()) warn("app.json has no description, so og:description is empty: it is set at planning intake (pw app --description); ask the user for one before deploying");
}

// The HTML of <section data-feature="name">…</section>, nested sections included; null when absent.
function section(html, name) {
  const start = html.search(new RegExp(`<section\\b[^>]*\\bdata-feature="${escapeRegExp(name)}"`));
  if (start < 0) return null;
  const tag = /<(\/?)section\b[^>]*>/g;
  tag.lastIndex = start;
  let depth = 0, m;
  while ((m = tag.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(start, tag.lastIndex);
  }
  return html.slice(start);
}

export function check(layer, name) {
  if (!layers[layer]) fail(`unknown layer ${layer}: shell, process, ui or ship`);
  console.log(`check ${layer}${name ? ` ${name}` : ""}`);
  layers[layer](name);
  console.log(`pass  ${layer}${name ? ` ${name}` : ""}`);
}
