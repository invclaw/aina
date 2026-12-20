import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createTestAppHarness,
  type TestAppHarness,
} from "../../helpers/test-app.js";

const BASE = "http://127.0.0.1:3334";

describe("/plugins/locales", () => {
  let harness: TestAppHarness;

  beforeEach(async () => {
    harness = await createTestAppHarness();
    const localizedDir = join(
      harness.config.dataDir,
      "fixtures",
      "bb-plugin-localized-demo",
    );
    await mkdir(join(localizedDir, "locales"), { recursive: true });
    await writeFile(
      join(localizedDir, "package.json"),
      JSON.stringify({
        name: "bb-plugin-localized-demo",
        version: "0.1.0",
        bb: {
          name: "Localized Demo",
          description: "Plugin with sidecar locale catalogs.",
          branding: { icon: "Globe" },
          server: "./server.ts",
        },
      }),
    );
    await writeFile(
      join(localizedDir, "server.ts"),
      "export default function plugin() {}\n",
    );
    await writeFile(
      join(localizedDir, "locales", "zh.json"),
      JSON.stringify({
        manifest: {
          name: "本地化示例",
          description: "通用中文描述",
        },
        commands: {
          "demo.open": { title: "打开示例" },
        },
      }),
    );
    await writeFile(
      join(localizedDir, "locales", "zh-CN.json"),
      JSON.stringify({
        manifest: {
          description: "简体中文覆盖描述",
        },
        settings: {
          mode: {
            label: "运行模式",
            optionLabels: { fast: "快速" },
          },
        },
      }),
    );
    await harness.pluginService.installPath(localizedDir);

    const plainDir = join(
      harness.config.dataDir,
      "fixtures",
      "bb-plugin-plain-demo",
    );
    await mkdir(plainDir, { recursive: true });
    await writeFile(
      join(plainDir, "package.json"),
      JSON.stringify({
        name: "bb-plugin-plain-demo",
        version: "0.1.0",
        bb: {
          name: "Plain Demo",
          description: "Plugin without locales.",
          branding: { icon: "Zap" },
          server: "./server.ts",
        },
      }),
    );
    await writeFile(
      join(plainDir, "server.ts"),
      "export default function plugin() {}\n",
    );
    await harness.pluginService.installPath(plainDir);
  });

  afterEach(async () => {
    await harness.cleanup();
  });

  it("serves deep-merged sidecar locale catalogs for requested locale", async () => {
    const response = await harness.app.request(
      `${BASE}/api/v1/plugins/locales?locale=zh_cn`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      locale: string;
      plugins: Record<string, unknown>;
    };
    expect(body.locale).toBe("zh-CN");
    expect(body.plugins["localized-demo"]).toEqual({
      manifest: {
        name: "本地化示例",
        description: "简体中文覆盖描述",
      },
      commands: {
        "demo.open": { title: "打开示例" },
      },
      settings: {
        mode: {
          label: "运行模式",
          optionLabels: { fast: "快速" },
        },
      },
    });
    expect(body.plugins["plain-demo"]).toBeUndefined();
  });

  it("rejects missing or invalid locale query parameters", async () => {
    const missing = await harness.app.request(`${BASE}/api/v1/plugins/locales`);
    expect(missing.status).toBe(400);

    const invalid = await harness.app.request(
      `${BASE}/api/v1/plugins/locales?locale=../etc/passwd`,
    );
    expect(invalid.status).toBe(400);
  });

  it("serves a 4th locale (ja-JP -> ja merge) from plugin sidecar files with zero Core code changes", async () => {
    const jaDir = join(harness.config.dataDir, "fixtures", "bb-plugin-ja-demo");
    await mkdir(join(jaDir, "locales"), { recursive: true });
    await writeFile(
      join(jaDir, "package.json"),
      JSON.stringify({
        name: "bb-plugin-ja-demo",
        version: "0.1.0",
        bb: {
          name: "Japanese Demo",
          description: "English fallback description.",
          branding: { icon: "Globe" },
          server: "./server.ts",
        },
      }),
    );
    await writeFile(
      join(jaDir, "server.ts"),
      "export default function plugin() {}\n",
    );
    await writeFile(
      join(jaDir, "locales", "ja.json"),
      JSON.stringify({
        manifest: { name: "日本語デモ" },
        commands: { "ja.run": { title: "実行" } },
      }),
    );
    await writeFile(
      join(jaDir, "locales", "ja-JP.json"),
      JSON.stringify({
        commands: { "ja.run": { title: "今すぐ実行" } },
      }),
    );
    await harness.pluginService.installPath(jaDir);

    const response = await harness.app.request(
      `${BASE}/api/v1/plugins/locales?locale=ja-JP`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      locale: string;
      plugins: Record<string, unknown>;
    };
    expect(body.locale).toBe("ja-JP");
    expect(body.plugins["ja-demo"]).toEqual({
      manifest: { name: "日本語デモ" },
      commands: { "ja.run": { title: "今すぐ実行" } },
    });
  });

  it("reflects plugin hot-upgrade additions and removes catalogs on uninstall without Core changes", async () => {
    const localizedDir = join(
      harness.config.dataDir,
      "fixtures",
      "bb-plugin-localized-demo",
    );
    await writeFile(
      join(localizedDir, "package.json"),
      JSON.stringify({
        name: "bb-plugin-localized-demo",
        version: "0.2.0",
        bb: {
          name: "Localized Demo",
          description: "Upgraded plugin with extra command.",
          branding: { icon: "Globe" },
          server: "./server.ts",
        },
      }),
    );
    await writeFile(
      join(localizedDir, "locales", "zh-CN.json"),
      JSON.stringify({
        manifest: {
          description: "热升级后的简体中文描述",
        },
        commands: {
          "demo.open": { title: "打开示例" },
          "demo.export": { title: "导出报告" },
        },
        settings: {
          mode: {
            label: "运行模式",
            optionLabels: { fast: "快速" },
          },
        },
      }),
    );

    await harness.pluginService.reload("localized-demo");

    const upgraded = await harness.app.request(
      `${BASE}/api/v1/plugins/locales?locale=zh-CN`,
    );
    expect(upgraded.status).toBe(200);
    const upgradedBody = (await upgraded.json()) as {
      plugins: Record<string, unknown>;
    };
    expect(upgradedBody.plugins["localized-demo"]).toEqual({
      manifest: {
        name: "本地化示例",
        description: "热升级后的简体中文描述",
      },
      commands: {
        "demo.open": { title: "打开示例" },
        "demo.export": { title: "导出报告" },
      },
      settings: {
        mode: {
          label: "运行模式",
          optionLabels: { fast: "快速" },
        },
      },
    });
    expect(upgradedBody.plugins["plain-demo"]).toBeUndefined();

    await harness.pluginService.remove("localized-demo");

    const afterUninstall = await harness.app.request(
      `${BASE}/api/v1/plugins/locales?locale=zh-CN`,
    );
    expect(afterUninstall.status).toBe(200);
    const afterUninstallBody = (await afterUninstall.json()) as {
      plugins: Record<string, unknown>;
    };
    expect(afterUninstallBody.plugins["localized-demo"]).toBeUndefined();
  });
});
