import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  hookVersion,
  pluginFiles,
  rewriteHookManifest,
} from "../src/agy/hooks.ts";

const PACKAGE_ROOT = resolve(import.meta.dirname, "..");
const NOTICE_FILES = ["LICENSE", "NOTICE", "BB-PLUGINS-LICENSE"];
const HOOK_ENTRIES = ["steer-hook", "schedule-hook"];

export function adaptHookManifest(rawHooks) {
  return rewriteHookManifest(rawHooks, (command) => {
    if (typeof command !== "string" || !command.startsWith("node ./")) {
      throw new Error(`Unexpected AGY hook command: ${command}`);
    }
    return (
      'if [ -n "$BB_AGY_NODE" ]; then ELECTRON_RUN_AS_NODE=1 exec "$BB_AGY_NODE" ' +
      command.slice(5) +
      "; else echo '{}'; fi"
    );
  });
}

export async function buildAntigravityAcp({
  outDir = join(PACKAGE_ROOT, "dist"),
  sourceDir = PACKAGE_ROOT,
  esbuildBuild,
} = {}) {
  const buildFn = esbuildBuild ?? (await import("esbuild")).build;
  const targetDir = resolve(outDir);
  const pluginOutDir = join(targetDir, "plugin");

  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(pluginOutDir, { recursive: true });

  const result = await buildFn({
    entryPoints: { "agy-entry": join(sourceDir, "agy-entry.mjs") },
    outdir: targetDir,
    entryNames: "[name]",
    chunkNames: "chunks/adapter-[hash]",
    outExtension: { ".js": ".mjs" },
    platform: "node",
    target: "node22",
    format: "esm",
    bundle: true,
    splitting: true,
    metafile: true,
    banner: {
      js: 'import { createRequire as bbAgyCreateRequire } from "node:module"; const require = bbAgyCreateRequire(import.meta.url);',
    },
  });

  const sourcePluginDir = join(sourceDir, "plugin");
  for (const file of pluginFiles) {
    if (file.endsWith(".mjs")) continue;
    copyFileSync(join(sourcePluginDir, file), join(pluginOutDir, file));
  }
  for (const hookName of HOOK_ENTRIES) {
    await buildFn({
      entryPoints: [join(sourcePluginDir, `${hookName}.ts`)],
      outfile: join(pluginOutDir, `${hookName}.mjs`),
      platform: "node",
      target: "node22",
      format: "esm",
      bundle: true,
    });
  }
  const adaptedHooks = adaptHookManifest(
    JSON.parse(readFileSync(join(sourcePluginDir, "hooks.json"), "utf8")),
  );
  const serializedHooks = JSON.stringify(adaptedHooks);
  writeFileSync(join(pluginOutDir, "hooks.json"), serializedHooks);

  const bbVersion = hookVersion(pluginOutDir);
  writeFileSync(join(pluginOutDir, "bb-version"), bbVersion);

  for (const file of NOTICE_FILES) {
    copyFileSync(join(sourceDir, file), join(targetDir, file));
  }

  return {
    outDir: targetDir,
    entry: join(targetDir, "agy-entry.mjs"),
    pluginDir: pluginOutDir,
    bbVersion,
    metafile: result.metafile,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await buildAntigravityAcp();
}
