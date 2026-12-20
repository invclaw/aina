import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { hookVersion, pluginFiles } from "../src/agy/hooks.ts";

const PACKAGE_ROOT = resolve(import.meta.dirname, "..");
const NOTICE_FILES = ["LICENSE", "NOTICE", "BB-PLUGINS-LICENSE"];
const HOOK_ENTRIES = ["steer-hook", "schedule-hook"];

export function adaptHookManifest(rawHooks) {
  if (!rawHooks || typeof rawHooks !== "object" || Array.isArray(rawHooks)) {
    throw new Error("Invalid AGY hook manifest");
  }
  const hooks = structuredClone(rawHooks);
  const steerHooks = hooks["agy-acp-steer"];
  if (
    !steerHooks ||
    typeof steerHooks !== "object" ||
    Array.isArray(steerHooks)
  ) {
    throw new Error('Missing "agy-acp-steer" section in AGY hook manifest');
  }
  let adaptedCount = 0;
  for (const group of Object.values(steerHooks)) {
    if (!Array.isArray(group)) {
      throw new Error("Invalid AGY hook group");
    }
    for (const rule of group) {
      const entries = Array.isArray(rule?.hooks) ? rule.hooks : [rule];
      for (const hook of entries) {
        if (
          typeof hook?.command !== "string" ||
          !hook.command.startsWith("node ./")
        ) {
          throw new Error(`Unexpected AGY hook command: ${hook?.command}`);
        }
        hook.command =
          'if [ -n "$BB_AGY_NODE" ]; then ELECTRON_RUN_AS_NODE=1 exec "$BB_AGY_NODE" ' +
          hook.command.slice(5) +
          "; else echo '{}'; fi";
        adaptedCount += 1;
      }
    }
  }
  if (adaptedCount === 0) {
    throw new Error('No hook commands found under "agy-acp-steer"');
  }
  return hooks;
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
    entryPoints: [join(sourceDir, "agy-entry.mjs")],
    outfile: join(targetDir, "agy-entry.mjs"),
    platform: "node",
    target: "node22",
    format: "esm",
    bundle: true,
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
