import { join, resolve } from "node:path";

export const bundleOptions = {
  platform: "node",
  target: "node24",
  format: "esm",
  bundle: true,
};

export async function stageAgyLauncher(repo, root, build) {
  const entry = resolve(repo, "scripts/fork-release/enhanced/agy.mjs");
  const result = await build({
    entryPoints: [entry],
    outfile: join(root, "agy.mjs"),
    ...bundleOptions,
    external: ["./usage.mjs"],
    metafile: true,
  });
  return result.metafile;
}

export async function stageAgyUsage(repo, root, build) {
  const entry = resolve(repo, "plugins/provider-acp/src/agy-usage.ts");
  const result = await build({
    entryPoints: [entry],
    outfile: join(root, "usage.mjs"),
    ...bundleOptions,
    conditions: ["source"],
    metafile: true,
    banner: {
      js: 'import { createRequire as bbCreateRequire } from "node:module"; const require = bbCreateRequire(import.meta.url);',
    },
  });
  return result.metafile;
}
