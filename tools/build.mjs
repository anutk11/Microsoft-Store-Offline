import { build, transform } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = resolve(root, "src");
const output = resolve(root, "userscript/Microsoft-Store-Offline.user.js");
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
  throw Error("Usage: node tools/build.mjs [--check]");
}

const parts = JSON.parse(await readFile(resolve(sourceRoot, "parts.json"), "utf8"));
if (
  !Array.isArray(parts) ||
  !parts.length ||
  new Set(parts).size !== parts.length ||
  !parts.every((p) => typeof p === "string" && /^[a-z0-9-]+(?:\/[a-z0-9-]+)*\.jsfrag$/.test(p))
) {
  throw Error("Invalid source module list");
}

// esbuild links the ordered text modules, not rewritten JavaScript ASTs.
// This keeps the original single lexical scope, initialization order,
// Tampermonkey header, and native/MV3 build markers byte-for-byte intact.
const imports = parts.map((part, i) => `import p${i} from ${JSON.stringify("./" + part)};`);
const entry =
  imports.join("\n") + "\nexport default [" + parts.map((_, i) => "p" + i) + '].join("");';
const linked = await build({
  absWorkingDir: root,
  stdin: {
    contents: entry,
    resolveDir: sourceRoot,
    sourcefile: "storepack-entry.mjs",
    loader: "js",
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  loader: { ".jsfrag": "text" },
  charset: "utf8",
  legalComments: "none",
  metafile: true,
  logLevel: "silent",
});
const inputs = Object.keys(linked.metafile.inputs).map((p) => resolve(root, p));
if (
  inputs.length !== parts.length + 1 ||
  !parts.every((p) => inputs.includes(resolve(sourceRoot, p))) ||
  Object.values(linked.metafile.outputs).some((o) => o.imports.length !== 0) ||
  linked.outputFiles.length !== 1
) {
  throw Error("Unexpected bundle inputs or external imports");
}
// Only esbuild-generated string literals and their join are executed here;
// the StorePack runtime itself is parsed, never executed by the builder.
const uri =
  "data:text/javascript;base64," + Buffer.from(linked.outputFiles[0].text).toString("base64");
const { default: source } = await import(uri);
const expected = Buffer.concat(
  await Promise.all(parts.map((p) => readFile(resolve(sourceRoot, p)))),
);
const bytes = Buffer.from(source, "utf8");
if (!bytes.equals(expected)) throw Error("esbuild did not preserve source bytes");
const version = (await readFile(resolve(root, "VERSION"), "ascii")).trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Invalid VERSION");
if (source.match(/^\/\/ @version\s+(\S+)$/m)?.[1] !== version) {
  throw Error("Source header differs from VERSION; run tools/sync_version.py");
}
if (!source.startsWith("// ==UserScript==\n") || !source.includes("\n// ==/UserScript==\n")) {
  throw Error("Missing userscript metadata");
}
if (source.split("const EMBEDDED_STUB = null; // @build-stub").length !== 2) {
  throw Error("Missing or duplicate native embedding marker");
}
await transform(source, { loader: "js", target: "esnext", legalComments: "none" });
new Script(source, { filename: output });
if (args[0] === "--check") {
  if (!bytes.equals(await readFile(output))) {
    throw Error("Generated userscript differs from committed file; run npm run build");
  }
} else {
  await writeFile(output, bytes);
}
console.log("SOURCE_BUILD_PASS", bytes.length, createHash("sha256").update(bytes).digest("hex"));
