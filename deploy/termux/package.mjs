// Run from the repository root after npm ci and npm run build.
// The custom HTTPS server needs Next's runtime, but no host-specific compiler.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import ts from "typescript";

if (!process.argv[2] || !existsSync(".next/BUILD_ID"))
  throw new Error(
    "Usage after npm run build: node deploy/termux/package.mjs NEW_DIRECTORY",
  );
const out = resolve(process.argv[2]);
mkdirSync(out, { mode: 0o700 });
const copy = (path) =>
  cpSync(path, join(out, path), {
    recursive: true,
    filter: (file) =>
      !file.endsWith(".map") &&
      !file.endsWith(".node") &&
      basename(file) !== "node_modules",
  });
for (const path of [
  "package.json",
  "server.mjs",
  "src/lib/startup-secrets.mjs",
  "public",
  "scripts/probe.py",
  "scripts/games.py",
  ".next/BUILD_ID",
  ".next/server",
  ".next/static",
])
  copy(path);
for (const file of readdirSync(".next")) {
  if (file.endsWith(".json") && !file.endsWith(".nft.json"))
    copy(join(".next", file));
}
// Transpile the typed config once so Termux never tries to load or fetch SWC.
writeFileSync(
  join(out, "next.config.mjs"),
  ts.transpileModule(readFileSync("next.config.ts", "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText,
);

const installed = JSON.parse(
  readFileSync("package-lock.json", "utf8"),
).packages;
const copied = new Set();
function dependency(name, parent = "") {
  let prefix = parent;
  let path;
  for (;;) {
    path = join(prefix, "node_modules", name);
    if (installed[path]) break;
    if (!prefix) throw new Error("Missing runtime dependency " + name);
    prefix = prefix.slice(0, Math.max(0, prefix.lastIndexOf("node_modules/")));
  }
  if (copied.has(path)) return;
  copied.add(path);
  copy(path);
  for (const child of Object.keys(installed[path].dependencies ?? {}))
    dependency(child, path);
}
for (const name of ["next", "react", "react-dom", "zod"]) dependency(name);
console.log("Packaged", copied.size, "runtime dependencies.");
