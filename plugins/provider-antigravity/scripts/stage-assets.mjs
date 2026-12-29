import { createRequire } from "node:module";
import { mkdir, realpath, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const pluginRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(pluginRoot, "../..");
const outDir = path.join(pluginRoot, "dist", "antigravity-acp");
const adapterRoot = await realpath(
  path.join(pluginRoot, "node_modules", "@bb/antigravity-acp"),
);
const buildToolsRoot = await realpath(
  path.join(pluginRoot, "node_modules", "@bb/plugin-build"),
);
const esbuild = createRequire(path.join(buildToolsRoot, "package.json"))(
  "esbuild",
);
const { buildAntigravityAcp } = await import(
  pathToFileURL(path.join(adapterRoot, "scripts/build.mjs")).href
);

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const adapter = await buildAntigravityAcp({
  outDir,
  sourceDir: adapterRoot,
  esbuildBuild: esbuild.build,
});

await esbuild.build({
  entryPoints: [path.join(pluginRoot, "scripts", "usage-entry.mjs")],
  outfile: path.join(outDir, "usage.mjs"),
  platform: "node",
  target: "node22",
  format: "esm",
  bundle: true,
  conditions: ["source"],
  absWorkingDir: repoRoot,
  banner: {
    js: 'import { createRequire as bbAgyCreateRequire } from "node:module"; const require = bbAgyCreateRequire(import.meta.url);',
  },
});

process.stdout.write(
  `antigravity plugin assets: ${path.relative(pluginRoot, adapter.outDir)}\n`,
);
