import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { readSelfEmbeddedAdapterAssets } from "../src/adapter-assets.js";

const execFileAsync = promisify(execFile);
const script = join(import.meta.dirname, "embed-host-assets.mjs");

it("appends the adapter payload and refreshes the artifact digest", async () => {
  const root = await mkdtemp(join(tmpdir(), "bb-agy-embed-"));
  try {
    const runtime = join(root, ".bundled-runtime", "dist");
    const assets = join(runtime, "antigravity-acp", "plugin");
    await mkdir(assets, { recursive: true });
    const hostFile = join(runtime, "host.js");
    const metaFile = join(runtime, "host.meta.json");
    await writeFile(hostFile, 'console.log("host");\n');
    await writeFile(metaFile, '{"artifactDigest":"stale"}\n');
    await writeFile(join(assets, "hooks.json"), "{}\n");
    await writeFile(join(assets, "steer-hook.mjs"), "// hook\n");

    await execFileAsync(process.execPath, [script], {
      env: { ...process.env, BB_AGY_PLUGIN_ROOT: root },
    });

    const host = await readFile(hostFile, "utf8");
    expect(host).toContain("/*BB_AGY_ASSETS:");
    const files = readSelfEmbeddedAdapterAssets(pathToFileURL(hostFile).href);
    expect(files["plugin/hooks.json"]).toBe(
      Buffer.from("{}\n").toString("base64"),
    );
    expect(files["plugin/steer-hook.mjs"]).toBe(
      Buffer.from("// hook\n").toString("base64"),
    );
    const digest = createHash("sha256")
      .update(await readFile(hostFile))
      .digest("hex");
    expect(JSON.parse(await readFile(metaFile, "utf8")).artifactDigest).toBe(
      digest,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
