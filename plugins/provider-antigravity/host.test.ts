import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { experimental_nativeRootsResolveOutputSchema } from "@get-bb/plugin-sdk/host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveAntigravityNativeRoots } from "./src/native-roots.js";

let tempRoot: string;
let homeDir: string;
let repoRoot: string;
let nestedCwd: string;

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), "bb-antigravity-roots-"));
  homeDir = path.join(tempRoot, "home");
  repoRoot = path.join(tempRoot, "repo");
  nestedCwd = path.join(repoRoot, "packages", "web");
  await mkdir(path.join(repoRoot, ".git"), { recursive: true });
  await mkdir(nestedCwd, { recursive: true });
  await mkdir(homeDir, { recursive: true });
});

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value), "utf8");
}

describe("Antigravity native plugin skill roots", () => {
  it("discovers enabled user and project ancestor plugin skill roots and respects config overrides", async () => {
    await writeJson(
      path.join(
        homeDir,
        ".gemini",
        "config",
        "plugins",
        "user-tools",
        "plugin.json",
      ),
      { name: "user-tools" },
    );
    await writeJson(
      path.join(
        homeDir,
        ".gemini",
        "plugins",
        "opt-in",
        ".gemini-plugin",
        "plugin.json",
      ),
      { name: "opt-in", disabled: true },
    );
    await writeJson(
      path.join(
        homeDir,
        ".gemini",
        "config",
        "plugins",
        "muted",
        "plugin.json",
      ),
      { name: "muted" },
    );
    await writeJson(path.join(homeDir, ".gemini", "config", "config.json"), {
      plugins: {
        "opt-in": { enabled: true },
        muted: { enabled: false },
      },
    });
    await writeJson(
      path.join(
        repoRoot,
        ".agents",
        "plugins",
        "repo-plugin",
        ".antigravity-plugin",
        "plugin.json",
      ),
      { name: "repo-plugin" },
    );
    await writeJson(
      path.join(nestedCwd, ".agent", "plugins", "nested-plugin", "plugin.json"),
      { name: "nested-plugin" },
    );
    await writeJson(
      path.join(repoRoot, ".agents", "plugins", "off-plugin", "plugin.json"),
      { name: "off-plugin", disabled: true },
    );

    const answer = await resolveAntigravityNativeRoots({
      cwd: nestedCwd,
      homeDir,
    });
    expect(
      experimental_nativeRootsResolveOutputSchema.safeParse(answer).success,
    ).toBe(true);
    expect(answer.skills).toEqual([
      {
        path: path.join(
          repoRoot,
          ".agents",
          "plugins",
          "repo-plugin",
          "skills",
        ),
        origin: "project",
        recursive: false,
        shape: "skills",
      },
      {
        path: path.join(
          nestedCwd,
          ".agent",
          "plugins",
          "nested-plugin",
          "skills",
        ),
        origin: "project",
        recursive: false,
        shape: "skills",
      },
      {
        path: path.join(
          homeDir,
          ".gemini",
          "config",
          "plugins",
          "user-tools",
          "skills",
        ),
        origin: "user",
        recursive: false,
        shape: "skills",
      },
      {
        path: path.join(homeDir, ".gemini", "plugins", "opt-in", "skills"),
        origin: "user",
        recursive: false,
        shape: "skills",
      },
    ]);

    const userOnly = await resolveAntigravityNativeRoots({
      cwd: null,
      homeDir,
    });
    expect(userOnly.skills?.every((root) => root.origin === "user")).toBe(true);
    expect(userOnly.skills).toHaveLength(2);
  });
});
