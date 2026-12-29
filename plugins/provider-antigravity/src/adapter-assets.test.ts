import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  asarUnpackedPath,
  materializeEmbeddedAdapterAssets,
  readSelfEmbeddedAdapterAssets,
  resolveAdapterAssets,
} from "./adapter-assets.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "bb-agy-assets-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeAssets(dir: string): Promise<void> {
  const adapter = join(dir, "antigravity-acp");
  const plugin = join(adapter, "plugin");
  await mkdir(plugin, { recursive: true });
  for (const file of ["agy-entry.mjs", "usage.mjs"])
    await writeFile(join(adapter, file), "// fixture\n");
  for (const file of [
    "plugin.json",
    "hooks.json",
    "steer-hook.mjs",
    "schedule-hook.mjs",
  ])
    await writeFile(join(plugin, file), "{}\n");
}

describe("Antigravity adapter assets", () => {
  it("resolves the plugin dist assets from a built plugin directory", async () => {
    await writeAssets(join(root, "dist"));
    expect(resolveAdapterAssets(root)).toEqual({
      entry: join(root, "dist", "antigravity-acp", "agy-entry.mjs"),
      pluginDir: join(root, "dist", "antigravity-acp", "plugin"),
      usageEntry: join(root, "dist", "antigravity-acp", "usage.mjs"),
    });
  });

  it("resolves assets beside a bundled host.js in the plugin dist directory", async () => {
    await writeAssets(join(root, "dist"));
    expect(resolveAdapterAssets(join(root, "dist"))).toMatchObject({
      entry: join(root, "dist", "antigravity-acp", "agy-entry.mjs"),
    });
  });

  it("uses the unpacked filesystem path for assets inside an Electron asar archive", async () => {
    const appRoot = join(root, "resources");
    const unpacked = join(
      appRoot,
      "app.asar.unpacked",
      "node_modules",
      "bb-app",
      "server",
      "dist",
      "builtin-plugins",
      "provider-antigravity",
      "dist",
    );
    await writeAssets(unpacked);
    const insideAsar = join(
      appRoot,
      "app.asar",
      "node_modules",
      "bb-app",
      "server",
      "dist",
      "builtin-plugins",
      "provider-antigravity",
      "dist",
    );
    const assets = resolveAdapterAssets(insideAsar);
    expect(assets?.entry).toBe(
      join(unpacked, "antigravity-acp", "agy-entry.mjs"),
    );
    expect(assets?.entry).toContain("app.asar.unpacked");
    expect(asarUnpackedPath(join(insideAsar, "x"))).toContain(
      "app.asar.unpacked",
    );
  });

  it("keeps the adapter available when the hook bundle is incomplete", async () => {
    await writeAssets(join(root, "dist"));
    await rm(join(root, "dist", "antigravity-acp", "plugin", "hooks.json"));
    const assets = resolveAdapterAssets(root);
    expect(assets?.entry).toBe(
      join(root, "dist", "antigravity-acp", "agy-entry.mjs"),
    );
    expect(assets?.pluginDir).toBeNull();
  });

  it("keeps an embedded adapter available without hook files", () => {
    const entry = Buffer.from("// entry\n").toString("base64");
    const assets = materializeEmbeddedAdapterAssets({
      "agy-entry.mjs": entry,
    });
    expect(assets?.entry).toContain("bb-agy-adapter-");
    expect(assets?.pluginDir).toBeNull();
  });

  it("materializes embedded host assets and only reuses a private cache", async () => {
    const files = {
      "agy-entry.mjs": Buffer.from("// entry\n").toString("base64"),
      "usage.mjs": Buffer.from("// usage\n").toString("base64"),
      "plugin/plugin.json": Buffer.from("{}\n").toString("base64"),
      "plugin/hooks.json": Buffer.from("{}\n").toString("base64"),
      "plugin/steer-hook.mjs": Buffer.from("// hook\n").toString("base64"),
      "plugin/schedule-hook.mjs": Buffer.from("// hook\n").toString("base64"),
    };
    const first = materializeEmbeddedAdapterAssets(files);
    const second = materializeEmbeddedAdapterAssets(files);
    const resolved = resolveAdapterAssets(join(root, "missing"), files);
    for (const assets of [first, second, resolved]) {
      expect(assets?.entry).toContain("bb-agy-adapter-");
      expect(readFileSync(assets!.entry, "utf8")).toBe("// entry\n");
      expect(
        readFileSync(join(assets!.pluginDir!, "steer-hook.mjs"), "utf8"),
      ).toBe("// hook\n");
    }

    if (process.platform === "win32") {
      expect(second?.entry).not.toBe(first?.entry);
      expect(resolved?.pluginDir).not.toBe(first?.pluginDir);
    } else {
      expect(second?.entry).toBe(first?.entry);
      expect(resolved?.pluginDir).toBe(first?.pluginDir);
    }
  });

  it("rejects embedded assets that escape the staging directory", () => {
    expect(() =>
      materializeEmbeddedAdapterAssets({ "../escape.mjs": "" }),
    ).toThrow(/Invalid embedded Antigravity adapter asset/);
  });

  it("reads an embedded payload appended to the running module", async () => {
    const modulePath = join(root, "host.mjs");
    const files = {
      "agy-entry.mjs": Buffer.from("// entry\n").toString("base64"),
      "plugin/plugin.json": Buffer.from("{}\n").toString("base64"),
      "plugin/hooks.json": Buffer.from("{}\n").toString("base64"),
      "plugin/steer-hook.mjs": Buffer.from("// hook\n").toString("base64"),
    };
    await writeFile(
      modulePath,
      `export default null;\n/*BB_AGY_ASSETS:${JSON.stringify(files)}*/\n`,
    );
    expect(
      readSelfEmbeddedAdapterAssets(pathToFileURL(modulePath).href),
    ).toEqual(files);
    expect(
      readSelfEmbeddedAdapterAssets(pathToFileURL(join(root, "missing")).href),
    ).toEqual({});
  });
});
