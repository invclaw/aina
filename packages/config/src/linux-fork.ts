import { execHostFile } from "@bb/process-utils/host-process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { forkReleasesApiUrl } from "./fork-release.js";

const tagPattern =
  /^fork-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-([1-9]\d{7})\.([1-9]\d*)$/u;
const manifestSchema = z.object({
  platform: z.literal("linux"),
  arch: z.enum(["x64", "arm64"]),
  tag: z.string().regex(tagPattern),
  source: z.string().regex(/^[a-f0-9]{40}$/u),
  version: z.string(),
  updateVersion: z.string(),
});

export function forkVersion(tag: string) {
  const match = tagPattern.exec(tag);
  if (!match) return null;
  return match[1] + "-fork." + match[2] + "." + match[3];
}

export function readLinuxFork(root: string) {
  const file = join(root, "release.json");
  if (!existsSync(file) || !existsSync(join(root, "enhanced/versions.json")))
    return null;
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!raw || typeof raw !== "object" || !("updateVersion" in raw)) return null;
  const release = manifestSchema.parse(raw);
  if (
    release.arch !== process.arch ||
    forkVersion(release.tag) !== release.updateVersion ||
    release.version !== release.updateVersion.split("-")[0]
  )
    throw new Error("Inconsistent BB Linux release manifest");
  return release;
}

export const runningLinuxFork =
  process.platform === "linux" &&
  (process.arch === "x64" || process.arch === "arm64")
    ? readLinuxFork(dirname(dirname(process.execPath)))
    : null;

export const forkReleasesApi = forkReleasesApiUrl;
const githubRelease = z.object({
  tag_name: z.string().regex(tagPattern),
  draft: z.literal(false),
  prerelease: z.boolean(),
  name: z.string().nullish(),
  target_commitish: z.string().optional(),
  body: z.string().nullish(),
  assets: z.array(
    z.object({
      name: z.string(),
      digest: z.string().nullish(),
      size: z.number(),
    }),
  ),
});

export function parseLinuxRelease(
  value: unknown,
  arch: z.infer<typeof manifestSchema>["arch"],
  channel: "stable" | "nightly" = "stable",
) {
  const parsed = githubRelease.safeParse(value);
  if (!parsed.success) return null;
  const { tag_name: tag, body, assets } = parsed.data;
  const { prerelease, name, target_commitish: target } = parsed.data;
  if (prerelease !== (channel === "nightly")) return null;
  if (prerelease && name !== "Linux Nightly " + tag) return null;
  const source =
    target && /^[0-9a-f]{40}$/u.test(target)
      ? target
      : (/^(?:Prebuilt (?:BB|aina) from commit|Linux x64 preview from) ([a-f0-9]{40})\./u.exec(
          body ?? "",
        )?.[1] ?? null);
  if (prerelease && !source) return null;
  const version = forkVersion(tag);
  const archive = `bb-${tag}-linux-${arch}.tar.gz`;
  const asset = assets.find((item) => item.name === archive);
  if (
    !version ||
    !asset ||
    asset.size <= 0 ||
    !asset.digest ||
    !/^sha256:[a-f0-9]{64}$/u.test(asset.digest)
  )
    return null;
  return {
    tag,
    source,
    version,
    archive,
    size: asset.size,
    sha256: asset.digest.slice(7),
    notes: body?.trim() ?? "",
  };
}

export async function readForkMetadata(
  tag: string | null,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<unknown> {
  if (tag !== null && !tagPattern.test(tag))
    throw new Error("Invalid release tag");
  const url =
    forkReleasesApi + (tag === null ? "?per_page=30" : "/tags/" + tag);
  const response = await fetchImpl(url, {
    headers: { accept: "application/vnd.github+json" },
    signal,
  });
  if (response.ok) return response.json();
  if (
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers.get("x-ratelimit-remaining") === "0" ||
        response.headers.has("retry-after")))
  ) {
    try {
      const { stdout } = await execHostFile(
        "gh",
        [
          "api",
          "--hostname",
          "github.com",
          url.slice("https://api.github.com".length),
        ],
        {
          signal,
          timeout: 10000,
          maxBuffer: 8 * 1024 * 1024,
          env: { ...process.env, GH_PROMPT_DISABLED: "1" },
        },
      );
      return JSON.parse(stdout);
    } catch {
      throw new Error(
        "GitHub release rate limit reached. Retry later or sign in with gh auth login on the server.",
      );
    }
  }
  throw new Error("GitHub release lookup failed: HTTP " + response.status);
}
