import { describe, expect, it } from "vitest";
import {
  computeProviderProfileHues,
  createProviderProfileTintStyle,
} from "./provider-profile-tabs";

function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 360 - diff);
}

describe("computeProviderProfileHues", () => {
  it("assigns separated, deterministic hues to profiles sharing a logo", () => {
    const catalog = [
      {
        id: "codex",
        displayName: "Codex",
        pluginId: "provider-codex",
        logoUrl: "/api/v1/plugins/provider-codex/assets/icon?h=abc",
      },
      {
        id: "codex-work",
        displayName: "Codex · Work",
        pluginId: "provider-codex",
        logoUrl: "/api/v1/plugins/provider-codex/assets/icon?h=abc",
      },
      {
        id: "codex-personal",
        displayName: "Codex · Personal",
        pluginId: "provider-codex",
        logoUrl: "/api/v1/plugins/provider-codex/assets/icon?h=abc",
      },
      {
        id: "claude-code",
        displayName: "Claude Code",
        pluginId: "provider-claude-code",
        logoUrl: "/api/v1/plugins/provider-claude-code/assets/icon?h=def",
      },
    ];

    const hues = computeProviderProfileHues(catalog);
    expect(hues.has("claude-code")).toBe(false);
    const codexHues = [
      hues.get("codex")!,
      hues.get("codex-work")!,
      hues.get("codex-personal")!,
    ];
    for (const hue of codexHues) {
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
    }
    expect(hueDistance(codexHues[0]!, codexHues[1]!)).toBeGreaterThanOrEqual(
      45,
    );
    expect(hueDistance(codexHues[0]!, codexHues[2]!)).toBeGreaterThanOrEqual(
      45,
    );
    expect(hueDistance(codexHues[1]!, codexHues[2]!)).toBeGreaterThanOrEqual(
      45,
    );

    const reordered = computeProviderProfileHues(
      [...catalog].reverse(),
      new Set(["codex-work", "codex", "claude-code"]),
    );
    expect(reordered.get("codex")).toBe(hues.get("codex"));
    expect(reordered.get("codex-work")).toBe(hues.get("codex-work"));
    expect(reordered.has("codex-personal")).toBe(false);
  });

  it("keeps distinct ACP icons untinted even when sharing a plugin asset hash", () => {
    const catalog = [
      {
        id: "acp-agy",
        displayName: "Antigravity",
        pluginId: "bb--provider-antigravity",
        logoUrl:
          "/api/v1/plugins/bb--provider-antigravity/assets/icons/antigravity.svg?h=same",
      },
      {
        id: "acp-cursor-sdk",
        displayName: "Cursor SDK",
        pluginId: "provider-acp",
        logoUrl:
          "/api/v1/plugins/provider-acp/assets/icons/registry-cursor.svg?h=same",
      },
      {
        id: "acp-dsh",
        displayName: "DeepSeek Harness",
        pluginId: "provider-acp",
        logoUrl: "/api/v1/plugins/provider-acp/assets/icons/dsh.svg?h=same",
      },
    ];

    expect(computeProviderProfileHues(catalog).size).toBe(0);
  });

  it("omits tints when only one member of a shared-icon group is visible", () => {
    const catalog = [
      {
        id: "acp-cursor",
        displayName: "Cursor",
        pluginId: "provider-acp",
        logoUrl:
          "/api/v1/plugins/provider-acp/assets/icons/registry-cursor.svg?h=same",
      },
      {
        id: "acp-cursor-sdk",
        displayName: "Cursor SDK",
        pluginId: "provider-acp",
        logoUrl:
          "/api/v1/plugins/provider-acp/assets/icons/registry-cursor.svg?h=same",
      },
    ];

    expect(
      computeProviderProfileHues(catalog, new Set(["acp-cursor-sdk"])).size,
    ).toBe(0);
    expect(
      computeProviderProfileHues(
        catalog,
        new Set(["acp-cursor", "acp-cursor-sdk"]),
      ).size,
    ).toBe(2);
  });

  it("respects distinct custom providerIcon plugin slots while grouping shared slot components", () => {
    const CatIcon = () => null;
    const CopilotIcon = () => null;
    const SharedAgyIcon = () => null;
    const catalog = [
      {
        id: "acp-codebuddy",
        displayName: "CodeBuddy",
        pluginId: "provider-acp",
        logoUrl: null,
        icon: { glyph: "Toolbox" },
      },
      {
        id: "acp-copilot",
        displayName: "Copilot",
        pluginId: "provider-acp",
        logoUrl: null,
        icon: { glyph: "Toolbox" },
      },
      {
        id: "acp-agy",
        displayName: "Antigravity",
        pluginId: "bb--provider-antigravity",
        logoUrl: null,
      },
      {
        id: "acp-example",
        displayName: "Example",
        pluginId: "provider-acp",
        logoUrl: null,
      },
    ];
    const slots = [
      {
        providerKind: "agent" as const,
        providerId: "acp-codebuddy",
        icon: CatIcon,
      },
      {
        providerKind: "agent" as const,
        providerId: "acp-copilot",
        icon: CopilotIcon,
      },
      {
        providerKind: "agent" as const,
        providerId: "acp-agy",
        icon: SharedAgyIcon,
      },
      {
        providerKind: "agent" as const,
        providerId: "acp-example",
        icon: SharedAgyIcon,
      },
    ];

    const hues = computeProviderProfileHues(catalog, undefined, slots);
    expect(hues.has("acp-codebuddy")).toBe(false);
    expect(hues.has("acp-copilot")).toBe(false);
    expect(hues.has("acp-agy")).toBe(true);
    expect(hues.has("acp-example")).toBe(true);
  });

  it("formats Safari 16-compatible theme tint variables without light-dark()", () => {
    expect(createProviderProfileTintStyle(undefined)).toBeUndefined();
    expect(createProviderProfileTintStyle(210)).toEqual({
      "--bb-tint-light": "oklch(0.48 0.17 210)",
      "--bb-tint-dark": "oklch(0.78 0.14 210)",
    });
  });
});
