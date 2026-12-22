// Bundles the process into one Lua module: prelude, process/app.lua,
// process/features/*.lua (sorted, each in its own `do … end` scope), runtime.
// The bundle is what deploy uploads and what the simulator and devnode run.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { at, rel, TOOLS } from "./paths.mjs";

// Lua 5.4-only syntax would pass local tests (wasmoon is 5.4) and fail on the
// node (luerl, 5.3). The rest is sandboxed or absent on the node.
const LINT = [
  [/<\s*(const|close)\s*>/, "<const>/<close> are Lua 5.4; the node runs Lua 5.3"],
  [/\bmath\.random\b/, "math.random is sandboxed on the node: derive randomness from a seed or commit-reveal"],
  [/\bos\.(time|clock|date)\b/, "the node has no clock: use ctx.height (block height, about 2 min per block)"],
  [/\bio\.|\bloadfile\b|\bdofile\b|\brequire\s*\(/, "no file or module loading on the node: keep everything in process/"],
];

const DEF = /^\s*(Handlers|Reads)\.([A-Za-z_]\w*)\s*=/;

// Parses `--- ` doc lines directly above each Handlers.X / Reads.Y definition.
export function definitions(src, file) {
  const lines = src.split("\n");
  const out = [];
  lines.forEach((line, i) => {
    const m = line.match(DEF);
    if (!m) return;
    const doc = [];
    for (let j = i - 1; j >= 0 && /^\s*---/.test(lines[j]); j--) doc.unshift(lines[j].replace(/^\s*---\s?/, ""));
    const text = doc.filter((d) => !d.startsWith("@")).join(" ").trim();
    const tag = (name) => doc.find((d) => d.startsWith(`@${name}`))?.slice(name.length + 1).trim();
    out.push({ kind: m[1] === "Handlers" ? "write" : "read", name: m[2], file, line: i + 1, doc: text, tags: tag("tags"), params: tag("params") });
  });
  return out;
}

export function sources() {
  const files = [];
  if (fs.existsSync(at("process/app.lua"))) files.push(at("process/app.lua"));
  const dir = at("process/features");
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".lua")).sort()) files.push(path.join(dir, f));
  return files;
}

export function bundle({ name = "app" } = {}) {
  const parts = [];
  const map = []; // { from, to, file, offset }: bundle line range -> source line
  let line = 1;
  const add = (text, file, wrap) => {
    const body = wrap ? `do -- ${file}\n${text}\nend\n` : `${text}\n`;
    const start = line + (wrap ? 1 : 0);
    const count = text.split("\n").length;
    map.push({ from: start, to: start + count - 1, file, offset: start - 1 });
    parts.push(body);
    line += body.split("\n").length - 1;
  };
  const header = `-- ${name}: bundled by tools/pw.mjs. Edit process/*.lua, not this file.`;
  parts.push(header + "\n");
  line += 1;
  add(fs.readFileSync(path.join(TOOLS, "lua/prelude.lua"), "utf8"), "tools/lua/prelude.lua", false);
  const defs = [];
  const problems = [];
  const files = sources();
  if (!files.length) throw new Error("no process sources: process/app.lua is missing");
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    const r = rel(file);
    src.split("\n").forEach((l, i) => {
      const code = l.replace(/--.*$/, "");
      for (const [re, why] of LINT) if (re.test(code)) problems.push(`${r}:${i + 1}: ${why}`);
    });
    defs.push(...definitions(src, r));
    add(src, r, true);
  }
  add(fs.readFileSync(path.join(TOOLS, "lua/runtime.lua"), "utf8"), "tools/lua/runtime.lua", false);
  const seen = new Map([["Reads.Rejected", "tools/lua/runtime.lua"]]);
  for (const d of defs) {
    const k = `${d.kind === "write" ? "Handlers" : "Reads"}.${d.name}`;
    if (seen.has(k)) problems.push(`${d.file}:${d.line}: ${k} is already defined in ${seen.get(k)}`);
    seen.set(k, d.file);
  }
  const code = parts.join("");
  return {
    code,
    sha: crypto.createHash("sha256").update(code).digest("hex").slice(0, 16),
    files: files.map(rel),
    defs,
    problems,
    // Maps "[string …]:123:" in a Lua error to the source file and line.
    locate(message) {
      return String(message).replace(/\[string "[^"]*"\]:(\d+):/g, (m, n) => {
        const hit = map.find((s) => n >= s.from && n <= s.to);
        return hit ? `${hit.file}:${n - hit.offset}:` : m;
      });
    },
  };
}
