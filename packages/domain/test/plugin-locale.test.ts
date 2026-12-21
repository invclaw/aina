import { describe, expect, it } from "vitest";
import {
  mergePluginLocaleCatalogs,
  normalizePluginLocaleTag,
  pluginLocaleCatalogSchema,
  resolvePluginLocaleCandidates,
} from "../src/plugin-locale.js";

describe("plugin-locale", () => {
  it("normalizes valid BCP-47 locale tags and rejects unsafe tags", () => {
    expect(normalizePluginLocaleTag("zh_cn")).toBe("zh-CN");
    expect(normalizePluginLocaleTag("zh-hant-tw")).toBe("zh-Hant-TW");
    expect(normalizePluginLocaleTag("pt_br")).toBe("pt-BR");
    expect(normalizePluginLocaleTag("JA")).toBe("ja");
    expect(normalizePluginLocaleTag("../secret")).toBeNull();
    expect(normalizePluginLocaleTag("en/us")).toBeNull();
    expect(normalizePluginLocaleTag("")).toBeNull();
  });

  it("builds ordered fallback chains from general to specific", () => {
    expect(resolvePluginLocaleCandidates("zh-TW")).toEqual([
      "zh",
      "zh-Hant",
      "zh-TW",
    ]);
    expect(resolvePluginLocaleCandidates("zh-CN")).toEqual([
      "zh",
      "zh-Hans",
      "zh-CN",
    ]);
    expect(resolvePluginLocaleCandidates("pt-BR")).toEqual(["pt", "pt-BR"]);
    expect(resolvePluginLocaleCandidates("ja")).toEqual(["ja"]);
  });

  it("validates and merges sidecar locale catalogs", () => {
    const base = pluginLocaleCatalogSchema.parse({
      manifest: { name: "基础名称", description: "基础描述" },
      commands: { open: { title: "打开" } },
      settings: {
        mode: {
          label: "模式",
          optionLabels: { fast: "快速", slow: "慢速" },
        },
      },
    });
    const regional = pluginLocaleCatalogSchema.parse({
      manifest: { name: "繁體名稱" },
      settings: {
        mode: {
          optionLabels: { fast: "极速" },
        },
      },
    });

    expect(mergePluginLocaleCatalogs(base, regional)).toEqual({
      manifest: { name: "繁體名稱", description: "基础描述" },
      commands: { open: { title: "打开" } },
      settings: {
        mode: {
          label: "模式",
          optionLabels: { fast: "极速", slow: "慢速" },
        },
      },
    });
  });
});
