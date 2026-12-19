import fs from "node:fs/promises";
import path from "node:path";
import {
  experimental_filterResolvedNativeRoots,
  type ExperimentalNativeRootsResolveAnswer,
} from "@get-bb/plugin-sdk/host";
import { z } from "zod";

const PLUGIN_MANIFEST_PATHS = [
  "plugin.json",
  path.join(".antigravity-plugin", "plugin.json"),
  path.join(".gemini-plugin", "plugin.json"),
] as const;

const PROJECT_PLUGIN_DIRECTORIES = [".agents", ".agent"] as const;

export const ANTIGRAVITY_NATIVE_SKILL_ROOTS = {
  user: [
    { path: ".gemini/config/skills" },
    { path: ".gemini/skills" },
    { path: ".agents/skills" },
  ],
  project: [
    { path: ".agents/skills", ancestors: true },
    { path: ".agent/skills", ancestors: true },
  ],
};

const pluginManifestSchema = z
  .object({ disabled: z.boolean().optional() })
  .passthrough();

const configSchema = z
  .object({
    plugins: z
      .record(
        z.string(),
        z.object({ enabled: z.boolean().optional() }).passthrough(),
      )
      .optional(),
  })
  .passthrough();

type AntigravityConfig = z.infer<typeof configSchema>;
type ResolvedRootOrigin = "project" | "user";
type ResolvedSkillRoot = NonNullable<
  ExperimentalNativeRootsResolveAnswer["skills"]
>[number];

async function readJsonFile<T>(
  filePath: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  let content: string;
  try {
    content = await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function childDirectoryPaths(directoryPath: string): Promise<string[]> {
  try {
    return (await fs.readdir(directoryPath, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(directoryPath, entry.name));
  } catch {
    return [];
  }
}

async function hasProjectRootMarker(directoryPath: string): Promise<boolean> {
  try {
    await fs.lstat(path.join(directoryPath, ".git"));
    return true;
  } catch {
    return false;
  }
}

async function resolveProjectAncestorDirectories(
  cwd: string,
): Promise<string[]> {
  const directories: string[] = [];
  let directoryPath = cwd;
  while (true) {
    directories.push(directoryPath);
    if (await hasProjectRootMarker(directoryPath)) {
      break;
    }
    const parentPath = path.dirname(directoryPath);
    if (parentPath === directoryPath) {
      directories.splice(1);
      break;
    }
    directoryPath = parentPath;
  }
  return directories.reverse();
}

async function pluginEnabled(
  pluginRootPath: string,
  config: AntigravityConfig | null,
): Promise<boolean> {
  for (const manifestPath of PLUGIN_MANIFEST_PATHS) {
    const manifest = await readJsonFile(
      path.join(pluginRootPath, manifestPath),
      pluginManifestSchema,
    );
    if (manifest !== null) {
      const choice = config?.plugins?.[path.basename(pluginRootPath)]?.enabled;
      return choice ?? manifest.disabled !== true;
    }
  }
  return false;
}

async function pluginSkillRoots(
  pluginsPath: string,
  origin: ResolvedRootOrigin,
  config: AntigravityConfig | null,
): Promise<ResolvedSkillRoot[]> {
  const roots: ResolvedSkillRoot[] = [];
  for (const pluginRootPath of await childDirectoryPaths(pluginsPath)) {
    if (await pluginEnabled(pluginRootPath, config)) {
      roots.push({
        origin,
        path: path.join(pluginRootPath, "skills"),
        recursive: false,
        shape: "skills",
      });
    }
  }
  return roots;
}

export async function resolveAntigravityNativeRoots(args: {
  cwd: string | null;
  homeDir: string;
}): Promise<ExperimentalNativeRootsResolveAnswer> {
  const geminiDir = path.join(args.homeDir, ".gemini");
  const config = await readJsonFile(
    path.join(geminiDir, "config", "config.json"),
    configSchema,
  );
  const skills: ResolvedSkillRoot[] = [];
  if (args.cwd !== null) {
    const ancestorDirs = await resolveProjectAncestorDirectories(args.cwd);
    for (const directoryPath of ancestorDirs) {
      for (const directoryName of PROJECT_PLUGIN_DIRECTORIES) {
        skills.push(
          ...(await pluginSkillRoots(
            path.join(directoryPath, directoryName, "plugins"),
            "project",
            config,
          )),
        );
      }
    }
  }
  for (const pluginsPath of [
    path.join(geminiDir, "config", "plugins"),
    path.join(geminiDir, "plugins"),
  ]) {
    skills.push(...(await pluginSkillRoots(pluginsPath, "user", config)));
  }
  return experimental_filterResolvedNativeRoots(
    { skills },
    { warn: console.warn },
  ).answer;
}
