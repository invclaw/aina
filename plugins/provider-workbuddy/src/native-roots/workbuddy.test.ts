import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { it, expect } from "vitest";
import { resolveWorkBuddyNativeRoots } from "./workbuddy.js";
it("resolves WorkBuddy and CodeBuddy custom config dir and plugin skill roots", async ({
  onTestFinished,
}) => {
  const tempRoot = await mkdtemp(path.join(tmpdir(), "bb-wb-"));
  onTestFinished(() => rm(tempRoot, { recursive: true, force: true }));
  const homeDir = path.join(tempRoot, "home");
  const customConfigDir = path.join(tempRoot, "custom-workbuddy");
  const codeBuddyDir = path.join(tempRoot, "custom-codebuddy");
  const workspaceDir = path.join(tempRoot, "workspace");
  const userPluginRoot = path.join(customConfigDir, "plugins", "team-helper");
  const disabledPluginRoot = path.join(
    customConfigDir,
    "plugins",
    "disabled-helper",
  );
  const projectPluginRoot = path.join(
    workspaceDir,
    ".workbuddy",
    "plugins",
    "repo-helper",
  );

  await Promise.all([
    mkdir(path.join(workspaceDir, ".git"), { recursive: true }),
    mkdir(path.join(userPluginRoot, ".workbuddy-plugin"), {
      recursive: true,
    }),
    mkdir(path.join(userPluginRoot, "skills"), { recursive: true }),
    mkdir(path.join(disabledPluginRoot, ".workbuddy-plugin"), {
      recursive: true,
    }),
    mkdir(path.join(disabledPluginRoot, "skills"), { recursive: true }),
    mkdir(path.join(projectPluginRoot, ".codebuddy-plugin"), {
      recursive: true,
    }),
    mkdir(path.join(projectPluginRoot, "skills"), { recursive: true }),
  ]);

  await Promise.all([
    writeFile(
      path.join(userPluginRoot, ".workbuddy-plugin", "plugin.json"),
      JSON.stringify({ name: "team-helper" }),
      "utf8",
    ),
    writeFile(
      path.join(disabledPluginRoot, ".workbuddy-plugin", "plugin.json"),
      JSON.stringify({ name: "disabled-helper", disabled: true }),
      "utf8",
    ),
    writeFile(
      path.join(projectPluginRoot, ".codebuddy-plugin", "plugin.json"),
      JSON.stringify({ name: "repo-helper" }),
      "utf8",
    ),
  ]);

  const answer = await resolveWorkBuddyNativeRoots({
    cwd: workspaceDir,
    homeDir,
    env: {
      WORKBUDDY_CONFIG_DIR: customConfigDir,
      CODEBUDDY_CONFIG_DIR: codeBuddyDir,
    },
  });

  expect(answer.skills).toEqual([
    {
      path: path.join(customConfigDir, "skills"),
      origin: "user",
      recursive: true,
      shape: "skills",
    },
    {
      path: path.join(customConfigDir, "skills-marketplace", "skills"),
      origin: "user",
      recursive: true,
      shape: "skills",
    },
    {
      path: path.join(codeBuddyDir, "skills"),
      origin: "user",
      recursive: true,
      shape: "skills",
    },
    {
      path: path.join(projectPluginRoot, "skills"),
      origin: "project",
      recursive: false,
      shape: "skills",
    },
    {
      path: path.join(userPluginRoot, "skills"),
      origin: "user",
      recursive: false,
      shape: "skills",
    },
  ]);
});
