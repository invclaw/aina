import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readPluginLocaleCatalog } from "./plugin-locales.js";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "bb-plugin-locales-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("readPluginLocaleCatalog", () => {
  it("merges general and regional sidecar files cleanly", async () => {
    const rootDir = await makeTempDir();
    await mkdir(path.join(rootDir, "locales"), { recursive: true });
    await writeFile(
      path.join(rootDir, "locales", "zh.json"),
      JSON.stringify({
        manifest: { name: "任务", description: "任务管理" },
        commands: { "new-task": { title: "新建任务" } },
      }),
    );
    await writeFile(
      path.join(rootDir, "locales", "zh-TW.json"),
      JSON.stringify({
        manifest: { name: "工作" },
        settings: {
          prefix: { label: "前綴", description: "工作編號前綴" },
        },
      }),
    );

    const catalog = await readPluginLocaleCatalog(rootDir, "zh-TW");
    expect(catalog).toEqual({
      manifest: { name: "工作", description: "任务管理" },
      commands: { "new-task": { title: "新建任务" } },
      settings: {
        prefix: { label: "前綴", description: "工作編號前綴" },
      },
    });
  });

  it("ignores malformed JSON, unknown fields, and symlinks escaping the plugin root", async () => {
    const rootDir = await makeTempDir();
    const outsideDir = await makeTempDir();
    await mkdir(path.join(rootDir, "locales"), { recursive: true });
    await writeFile(
      path.join(outsideDir, "secret.json"),
      JSON.stringify({ manifest: { name: "Leaked" } }),
    );
    await symlink(
      path.join(outsideDir, "secret.json"),
      path.join(rootDir, "locales", "ja.json"),
    );
    await writeFile(
      path.join(rootDir, "locales", "de.json"),
      JSON.stringify({ manifest: { name: "Ok", unexpected: true } }),
    );

    expect(await readPluginLocaleCatalog(rootDir, "ja")).toBeNull();
    expect(await readPluginLocaleCatalog(rootDir, "de")).toBeNull();
    expect(await readPluginLocaleCatalog(rootDir, "../ja")).toBeNull();
  });
});
