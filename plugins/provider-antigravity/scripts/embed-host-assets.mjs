import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const pluginRoot = path.resolve(
  process.env.BB_AGY_PLUGIN_ROOT ?? path.join(import.meta.dirname, ".."),
);
const runtimeRoot = path.join(pluginRoot, ".bundled-runtime");
const hostFile = path.join(runtimeRoot, "dist", "host.js");
const hostMetaFile = path.join(runtimeRoot, "dist", "host.meta.json");
const assetsRoot = path.join(runtimeRoot, "dist", "antigravity-acp");
const marker = "/*BB_AGY_ASSETS:";

async function collect(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = {};
  for (const entry of entries.sort((left, right) =>
    left.name.localeCompare(right.name),
  )) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      Object.assign(files, await collect(absolutePath, relativePath));
    } else if (entry.isFile()) {
      files[relativePath] = (await readFile(absolutePath)).toString("base64");
    }
  }
  return files;
}

const files = await collect(assetsRoot);
const payload = JSON.stringify(files);
if (payload.includes("*/"))
  throw new Error("Embedded Antigravity adapter payload cannot contain */");
let host = await readFile(hostFile, "utf8");
await writeFile(
  hostFile,
  `${host}${host.endsWith("\n") ? "" : "\n"}${marker}${payload}*/\n`,
);
const digest = createHash("sha256")
  .update(await readFile(hostFile))
  .digest("hex");
const meta = JSON.parse(await readFile(hostMetaFile, "utf8"));
await writeFile(
  hostMetaFile,
  `${JSON.stringify({ ...meta, artifactDigest: digest }, null, 2)}\n`,
);
process.stdout.write(
  `antigravity host artifact: embedded ${Object.keys(files).length} adapter files in ` +
    `${path.relative(pluginRoot, hostFile)}\n`,
);
