import path from "node:path";
import type {
  AcpNativeRootsResolver,
  AcpNativeRootsResolverArgs,
  AcpResolvedSkillRoot,
} from "./resolver.js";
import {
  childDirectoryPaths,
  readJsonFile,
  resolveConfiguredHomeDirectory,
  resolveProjectAncestorDirectories,
  skillsRoot,
  type ResolvedRootOrigin,
} from "./shared.js";
import { z } from "zod";

const PLUGIN_MANIFEST_PATHS = [
  "plugin.json",
  path.join(".workbuddy-plugin", "plugin.json"),
  path.join(".codebuddy-plugin", "plugin.json"),
  path.join(".claude-plugin", "plugin.json"),
];

const PROJECT_PLUGIN_DIRECTORIES = [".workbuddy", ".codebuddy"];

const pluginManifestSchema = z
  .object({ disabled: z.boolean().optional() })
  .passthrough();

async function pluginEnabled(pluginRootPath: string): Promise<boolean> {
  for (const manifestPath of PLUGIN_MANIFEST_PATHS) {
    const manifest = await readJsonFile(
      path.join(pluginRootPath, manifestPath),
      pluginManifestSchema,
    );
    if (manifest !== null) {
      return manifest.disabled !== true;
    }
  }
  return false;
}

async function pluginSkillRoots(
  pluginsPath: string,
  origin: ResolvedRootOrigin,
): Promise<AcpResolvedSkillRoot[]> {
  const roots: AcpResolvedSkillRoot[] = [];
  for (const pluginRootPath of await childDirectoryPaths(pluginsPath)) {
    if (await pluginEnabled(pluginRootPath)) {
      roots.push(
        skillsRoot({
          origin,
          path: path.join(pluginRootPath, "skills"),
          recursive: false,
        }),
      );
    }
  }
  return roots;
}

async function projectPluginsPaths(
  args: AcpNativeRootsResolverArgs,
): Promise<string[]> {
  if (args.cwd === null) {
    return [];
  }
  const { directories } = await resolveProjectAncestorDirectories(args.cwd);
  return directories.flatMap((directoryPath) =>
    PROJECT_PLUGIN_DIRECTORIES.map((directoryName) =>
      path.join(directoryPath, directoryName, "plugins"),
    ),
  );
}

function appendUniqueRoot(
  roots: AcpResolvedSkillRoot[],
  seen: Set<string>,
  root: AcpResolvedSkillRoot,
): void {
  const key = `${root.origin}:${path.resolve(root.path)}`;
  if (seen.has(key)) {
    return;
  }
  seen.add(key);
  roots.push(root);
}

export const resolveWorkBuddyNativeRoots: AcpNativeRootsResolver = async (
  args,
) => {
  const workbuddyDir = resolveConfiguredHomeDirectory(
    args.homeDir,
    args.env.WORKBUDDY_CONFIG_DIR,
    ".workbuddy",
  );
  const codebuddyDir = resolveConfiguredHomeDirectory(
    args.homeDir,
    args.env.CODEBUDDY_CONFIG_DIR,
    ".codebuddy",
  );

  const skills: AcpResolvedSkillRoot[] = [];
  const seen = new Set<string>();

  for (const dir of [
    path.join(workbuddyDir, "skills"),
    path.join(workbuddyDir, "skills-marketplace", "skills"),
    path.join(codebuddyDir, "skills"),
  ]) {
    appendUniqueRoot(
      skills,
      seen,
      skillsRoot({ origin: "user", path: dir, recursive: true }),
    );
  }

  for (const pluginsPath of await projectPluginsPaths(args)) {
    for (const root of await pluginSkillRoots(pluginsPath, "project")) {
      appendUniqueRoot(skills, seen, root);
    }
  }

  for (const pluginsPath of [
    path.join(workbuddyDir, "plugins"),
    path.join(codebuddyDir, "plugins"),
  ]) {
    for (const root of await pluginSkillRoots(pluginsPath, "user")) {
      appendUniqueRoot(skills, seen, root);
    }
  }

  return { skills };
};

export const WORKBUDDY_NATIVE_ROOTS_RESOLVERS: Readonly<
  Record<string, AcpNativeRootsResolver>
> = {
  "acp-codebuddy": resolveWorkBuddyNativeRoots,
  "acp-codebuddy-code": resolveWorkBuddyNativeRoots,
  "acp-workbuddy": resolveWorkBuddyNativeRoots,
};
