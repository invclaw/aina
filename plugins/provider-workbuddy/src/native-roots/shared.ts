import fs from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import type {
  AcpNativeRootsEnvironment,
  AcpResolvedSkillRoot,
} from "./resolver.js";

export type ResolvedRootOrigin = "project" | "user";

export function resolveStoredPath(homeDir: string, storedPath: string): string {
  if (storedPath === "~") {
    return homeDir;
  }
  if (storedPath.startsWith("~/")) {
    return path.join(homeDir, storedPath.slice(2));
  }
  return path.resolve(homeDir, storedPath);
}

export function resolveConfiguredHomeDirectory(
  homeDir: string,
  configured: string | undefined,
  ...defaultSegments: string[]
): string {
  const trimmed = configured?.trim();
  return trimmed
    ? resolveStoredPath(homeDir, trimmed)
    : path.join(homeDir, ...defaultSegments);
}

export async function readJsonFile<T>(
  filePath: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  return readParsedFile(filePath, JSON.parse, schema);
}

export async function readParsedFile<T>(
  filePath: string,
  parse: (content: string) => unknown,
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
    value = parse(content);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

async function hasProjectRootMarker(directoryPath: string): Promise<boolean> {
  try {
    await fs.lstat(path.join(directoryPath, ".git"));
    return true;
  } catch {
    return false;
  }
}

export async function resolveProjectAncestorDirectories(cwd: string): Promise<{
  directories: string[];
  projectRootPath: string;
}> {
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

  const projectRootPath = directories.at(-1) ?? cwd;
  return { directories: directories.reverse(), projectRootPath };
}

export async function childDirectoryPaths(
  directoryPath: string,
): Promise<string[]> {
  try {
    return (await fs.readdir(directoryPath, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(directoryPath, entry.name));
  } catch {
    return [];
  }
}

export function skillsRoot(args: {
  ancestors?: boolean;
  origin: ResolvedRootOrigin;
  path: string;
  recursive: boolean;
  skipIfManifest?: string;
}): AcpResolvedSkillRoot {
  return {
    path: args.path,
    origin: args.origin,
    recursive: args.recursive,
    ...(args.ancestors === true ? { ancestors: true } : {}),
    ...(args.skipIfManifest === undefined
      ? {}
      : { skipIfManifest: args.skipIfManifest }),
    shape: "skills",
  };
}
