#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const IMAGE_DIR = "docker/local-ci";

export function imageLockPath(repoRoot) {
  return join(repoRoot, IMAGE_DIR, "image.json");
}

export function dockerfilePath(repoRoot) {
  return join(repoRoot, IMAGE_DIR, "Dockerfile");
}

export function readImageLock(repoRoot) {
  return JSON.parse(readFileSync(imageLockPath(repoRoot), "utf8"));
}

export function verifyImageLock({ repoRoot = process.cwd() } = {}) {
  const errors = [];
  const image = readImageLock(repoRoot);
  const dockerfile = readFileSync(dockerfilePath(repoRoot), "utf8");
  if (!/^FROM \S+@sha256:[a-f0-9]{64}/mu.test(dockerfile)) {
    errors.push("Dockerfile FROM must pin the base image by sha256 digest");
  }
  if (
    !dockerfile
      .split("\n")
      .includes(`FROM ${image.baseImage}@${image.baseDigest}`) ||
    !image.baseImage.startsWith(`node:${image.nodeVersion}-`)
  ) {
    errors.push(
      `Dockerfile base digest does not match image.json ${image.baseDigest}`,
    );
  }
  for (const [key, variable] of [
    ["pnpmVersion", "PNPM_VERSION"],
    ["bunVersion", "BUN_VERSION"],
  ]) {
    if (!dockerfile.split(/\s+/u).includes(`${variable}=${image[key]}`)) {
      errors.push(`Dockerfile does not pin ${key} ${image[key]}`);
    }
  }
  if (!Array.isArray(image.platforms) || image.platforms.length === 0) {
    errors.push("image.json must list supported platforms");
  }
  if (image.published !== null) {
    if (
      typeof image.published?.ref !== "string" ||
      !/^sha256:[a-f0-9]{64}$/u.test(image.published?.digest ?? "")
    ) {
      errors.push("image.json published must be { ref, digest }");
    }
  }
  return { ok: errors.length === 0, errors, image, dockerfile };
}

export function buildKey({ dockerfile, image }) {
  return createHash("sha256")
    .update(dockerfile)
    .update(JSON.stringify(image))
    .digest("hex");
}

export function imageTag(image, key) {
  return `${image.name}:${image.tag}-${key.slice(0, 16)}`;
}

export function imageCachePath(env = process.env) {
  return join(
    env.BB_CI_CACHE_DIR ?? join(homedir(), ".cache", "bb-ci"),
    "docker-image.json",
  );
}

function docker(args, options = {}) {
  return spawnSync("docker", args, {
    encoding: "utf8",
    ...options,
  });
}

export function inspectImage(imageId) {
  const result = docker([
    "image",
    "inspect",
    imageId,
    "--format",
    "{{json .}}",
  ]);
  if (result.status !== 0) return null;
  const info = JSON.parse(result.stdout);
  return {
    id: info.Id,
    digests: info.RepoDigests ?? [],
    platform: `${info.Os}/${info.Architecture}`,
    key: info.Config?.Labels?.["bb.ci.build-key"],
  };
}

function verifyLocalImage(info, key, platform, expectedId) {
  if (info.platform !== platform)
    throw new Error(
      `Local CI image platform mismatch: expected ${platform}, got ${info.platform}`,
    );
  if (info.key !== key)
    throw new Error(
      "Local CI image build key mismatch with Dockerfile and image.json base digest",
    );
  if (
    !/^sha256:[a-f0-9]{64}$/u.test(info.id) ||
    (expectedId && info.id !== expectedId)
  )
    throw new Error(
      `Local CI image digest mismatch: expected ${expectedId ?? "sha256 ID"}, got ${info.id}`,
    );
}

export function resolveImage({
  repoRoot = process.cwd(),
  env = process.env,
  build = true,
  platform = process.arch === "arm64" ? "linux/arm64" : "linux/amd64",
  log = (message) => process.stderr.write(`${message}\n`),
} = {}) {
  const verified = verifyImageLock({ repoRoot });
  if (!verified.ok) {
    throw new Error(
      `Invalid Local CI image lock: ${verified.errors.join("; ")}`,
    );
  }
  const { image, dockerfile } = verified;
  if (!image.platforms.includes(platform))
    throw new Error(`Unsupported CI image platform ${platform}`);
  const key = buildKey({ dockerfile, image });
  if (image.published) {
    const reference = `${image.published.ref}@${image.published.digest}`;
    const existing = inspectImage(reference);
    if ((!existing || existing.platform !== platform) && build) {
      log(`Pulling shared Local CI image ${reference}`);
      const pull = docker(["pull", "--platform", platform, reference], {
        stdio: "inherit",
      });
      if (pull.status !== 0) {
        throw new Error(
          `Cannot pull the published Local CI image ${reference}. Check network access or run with --build-local-image.`,
        );
      }
    }
    const inspected = inspectImage(reference);
    if (!inspected || inspected.platform !== platform) {
      throw new Error(`Published Local CI image ${reference} is unavailable`);
    }
    if (
      !inspected.digests.some((entry) =>
        entry.endsWith("@" + image.published.digest),
      )
    ) {
      throw new Error(
        `Local image digests do not include the published digest ${image.published.digest}`,
      );
    }
    return {
      reference,
      id: inspected.id,
      baseDigest: image.baseDigest,
      nodeVersion: image.nodeVersion,
      pnpmVersion: image.pnpmVersion,
      buildKey: key,
      platform,
      source: "published",
    };
  }
  const cachePath = imageCachePath(env);
  let cache = null;
  if (existsSync(cachePath)) {
    try {
      cache = JSON.parse(readFileSync(cachePath, "utf8"));
    } catch {
      cache = null;
    }
  }
  const cached =
    cache?.buildKey === key && typeof cache.imageId === "string"
      ? inspectImage(cache.imageId)
      : null;
  const tag = imageTag(image, key);
  const local = cached ?? inspectImage(tag);
  if (local) {
    verifyLocalImage(
      local,
      key,
      platform,
      cache?.buildKey === key ? cache.imageId : null,
    );
    return {
      reference: local.id,
      id: local.id,
      baseDigest: image.baseDigest,
      nodeVersion: image.nodeVersion,
      pnpmVersion: image.pnpmVersion,
      buildKey: key,
      platform,
      source: "cache",
    };
  }
  if (!build) {
    throw new Error(
      "Local CI image is not built. Run `node scripts/ci-image.mjs build` first or allow the build.",
    );
  }
  log(`Building Local CI image ${tag} (${platform})`);
  const result = docker(
    [
      "build",
      "--platform",
      platform,
      "--file",
      dockerfilePath(repoRoot),
      "--tag",
      tag,
      "--label",
      `bb.ci.build-key=${key}`,
      "--label",
      `bb.ci.node=${image.nodeVersion}`,
      "--label",
      `bb.ci.pnpm=${image.pnpmVersion}`,
      join(repoRoot, IMAGE_DIR),
    ],
    { stdio: "inherit" },
  );
  if (result.status !== 0) {
    throw new Error("Local CI image build failed");
  }
  const inspected = inspectImage(tag);
  if (!inspected) throw new Error("Cannot inspect the built Local CI image");
  verifyLocalImage(inspected, key, platform);
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileSync(
    cachePath,
    `${JSON.stringify({ buildKey: key, imageId: inspected.id, tag, builtAt: new Date().toISOString() }, null, 2)}\n`,
  );
  return {
    reference: tag,
    id: inspected.id,
    baseDigest: image.baseDigest,
    nodeVersion: image.nodeVersion,
    pnpmVersion: image.pnpmVersion,
    buildKey: key,
    platform,
    source: "built",
  };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      platform: { type: "string" },
      "repo-root": { type: "string" },
    },
  });
  const repoRoot = resolve(values["repo-root"] ?? process.cwd());
  const command = positionals[0] ?? "show";
  if (command === "verify-lock") {
    const result = verifyImageLock({ repoRoot });
    if (values.json)
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    else if (result.ok)
      process.stdout.write("Local CI image lock is consistent.\n");
    else
      for (const error of result.errors) process.stderr.write(`- ${error}\n`);
    process.exitCode = result.ok ? 0 : 1;
    return;
  }
  if (command === "build" || command === "show") {
    const image = resolveImage({
      repoRoot,
      build: command === "build",
      platform: values.platform,
    });
    if (values.json) {
      process.stdout.write(`${JSON.stringify(image, null, 2)}\n`);
    } else {
      process.stdout.write(
        `${image.id} (${image.reference}, node ${image.nodeVersion}, pnpm ${image.pnpmVersion}, ${image.platform})\n`,
      );
    }
    return;
  }
  throw new Error(`Unknown command ${command}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `ci-image error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
