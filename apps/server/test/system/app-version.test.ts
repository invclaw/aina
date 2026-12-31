import { describe, expect, it, vi } from "vitest";
import { createAppVersionService } from "../../src/services/system/app-version.js";
import { testLogger } from "../helpers/test-app.js";

interface StubFetchOptions {
  body?: unknown;
  ok?: boolean;
  status?: number;
  throwError?: Error;
}

interface FetchCall {
  url: string;
  signal: AbortSignal | null;
}

function createStubFetch(
  responses: StubFetchOptions[],
  calls: FetchCall[],
): typeof fetch {
  let index = 0;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.toString()
          : String(input);
    calls.push({ url, signal: init?.signal ?? null });
    const response = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (response.throwError) {
      throw response.throwError;
    }
    return new Response(
      response.body === undefined ? "" : JSON.stringify(response.body),
      {
        status: response.status ?? 200,
        headers: { "content-type": "application/json" },
      },
    );
  }) as unknown as typeof fetch;
}

describe("createAppVersionService", () => {
  it("reports the source commit without comparing the checkout to npm", async () => {
    const calls: FetchCall[] = [];
    const service = createAppVersionService({
      sourceCommit: "a".repeat(40),
      installKind: "source",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "9.9.9" } }], calls),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.currentCommit).toBe("a".repeat(40));
    expect(response.latestVersion).toBeNull();
    expect(response.updateAvailable).toBe(false);
    expect(calls).toEqual([]);
  });

  it("skips the npm lookup in development mode", async () => {
    const calls: FetchCall[] = [];
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: true },
      fetchImpl: createStubFetch([{ body: { version: "0.0.6" } }], calls),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response).toEqual({
      currentCommit: null,
      currentVersion: "0.0.5",
      isDevelopment: true,
      latestVersion: null,
      installKind: "npm",
      source: "npm",
      updateAvailable: false,
      upgradeCommand: "npx bb-app@latest",
    });
    expect(calls).toEqual([]);
  });

  it("reports updateAvailable=true when npm latest is greater", async () => {
    const calls: FetchCall[] = [];
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "0.0.6" } }], calls),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBe("0.0.6");
    expect(response.updateAvailable).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://registry.npmjs.org/bb-app/latest");
  });

  it("checks the nightly dist-tag when running a nightly build", async () => {
    const calls: FetchCall[] = [];
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.43.5-nightly.100.1", isDevelopment: false },
      fetchImpl: createStubFetch(
        [{ body: { version: "0.43.5-nightly.101.1" } }],
        calls,
      ),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(calls[0]?.url).toBe("https://registry.npmjs.org/bb-app/nightly");
    expect(response.updateAvailable).toBe(true);
    expect(response.upgradeCommand).toBe("npx bb-app@nightly");
  });

  it("offers a newer stable release to a nightly build when nightly lags behind", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push({ url, signal: null });
      const version = url.endsWith("/nightly")
        ? "0.43.5-nightly.100.1"
        : "0.44.0";
      return new Response(JSON.stringify({ version }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.43.5-nightly.100.1", isDevelopment: false },
      fetchImpl,
      logger: testLogger,
    });

    const response = await service.getSystemVersion();

    expect(calls.map((call) => call.url).sort()).toEqual([
      "https://registry.npmjs.org/bb-app/latest",
      "https://registry.npmjs.org/bb-app/nightly",
    ]);
    expect(response.latestVersion).toBe("0.44.0");
    expect(response.upgradeCommand).toBe("npx bb-app@latest");
  });

  it("reports updateAvailable=false when versions are equal", async () => {
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.6", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "0.0.6" } }], []),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBe("0.0.6");
    expect(response.updateAvailable).toBe(false);
  });

  it("reports updateAvailable=false when local is ahead of npm latest", async () => {
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "9.9.9", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "0.0.6" } }], []),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBe("0.0.6");
    expect(response.updateAvailable).toBe(false);
  });

  it("returns latestVersion=null when npm fails and there is no cache", async () => {
    const warn = vi.fn();
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch(
        [{ throwError: new Error("network down") }],
        [],
      ),
      logger: { ...testLogger, warn },
    });
    const response = await service.getSystemVersion();
    expect(response).toEqual({
      currentCommit: null,
      currentVersion: "0.0.5",
      isDevelopment: false,
      latestVersion: null,
      installKind: "npm",
      source: "npm",
      updateAvailable: false,
      upgradeCommand: "npx bb-app@latest",
    });
    expect(warn).toHaveBeenCalled();
  });

  it("returns latestVersion=null when npm returns a non-200 status", async () => {
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch([{ ok: false, status: 429, body: {} }], []),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBeNull();
    expect(response.updateAvailable).toBe(false);
  });

  it("returns latestVersion=null when npm returns an unexpected payload", async () => {
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { unexpected: true } }], []),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBeNull();
  });

  it("returns latestVersion but updateAvailable=false when current version is not semver", async () => {
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "totally-not-semver", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "0.0.6" } }], []),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBe("0.0.6");
    expect(response.updateAvailable).toBe(false);
  });

  it("caches the npm result and avoids repeat fetches inside the TTL", async () => {
    const calls: FetchCall[] = [];
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch(
        [{ body: { version: "0.0.6" } }, { body: { version: "0.0.7" } }],
        calls,
      ),
      logger: testLogger,
    });
    const first = await service.getSystemVersion();
    const second = await service.getSystemVersion();
    expect(first.latestVersion).toBe("0.0.6");
    expect(second.latestVersion).toBe("0.0.6");
    expect(calls).toHaveLength(1);
  });

  it("bypasses the npm cache for a forced check", async () => {
    const calls: FetchCall[] = [];
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch(
        [{ body: { version: "0.0.6" } }, { body: { version: "0.0.7" } }],
        calls,
      ),
      logger: testLogger,
    });
    const first = await service.getSystemVersion();
    const second = await service.getSystemVersion({ forceRefresh: true });
    expect(first.latestVersion).toBe("0.0.6");
    expect(second.latestVersion).toBe("0.0.7");
    expect(calls).toHaveLength(2);
  });

  it("dedupes concurrent inflight requests", async () => {
    const calls: FetchCall[] = [];
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "0.0.6" } }], calls),
      logger: testLogger,
    });
    const [first, second] = await Promise.all([
      service.getSystemVersion(),
      service.getSystemVersion(),
    ]);
    expect(first.latestVersion).toBe("0.0.6");
    expect(second.latestVersion).toBe("0.0.6");
    expect(calls).toHaveLength(1);
  });

  it("returns latestVersion=null after TTL expiry even if the prior cache held a value (no stale fallback)", async () => {
    const calls: FetchCall[] = [];
    let currentTime = 1_000;
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      cacheTtlMs: 100,
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch(
        [
          { body: { version: "0.0.6" } },
          { throwError: new Error("npm down later") },
        ],
        calls,
      ),
      logger: testLogger,
      now: () => currentTime,
    });
    const first = await service.getSystemVersion();
    expect(first.latestVersion).toBe("0.0.6");
    currentTime += 1_000;
    const second = await service.getSystemVersion();
    expect(second.latestVersion).toBeNull();
    expect(second.updateAvailable).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("treats a published prerelease latest as an update when local is the stable predecessor", async () => {
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "0.0.6-alpha.1" } }], []),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBe("0.0.6-alpha.1");
    expect(response.updateAvailable).toBe(true);
  });

  it("does not flag updateAvailable when local is the stable that follows a published prerelease", async () => {
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "0.0.5-alpha.1" } }], []),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBe("0.0.5-alpha.1");
    expect(response.updateAvailable).toBe(false);
  });

  it("ignores semver build metadata when comparing equal versions", async () => {
    const service = createAppVersionService({
      sourceCommit: null,
      installKind: "npm",
      config: { appVersion: "0.0.5", isDevelopment: false },
      fetchImpl: createStubFetch([{ body: { version: "0.0.5+build.1" } }], []),
      logger: testLogger,
    });
    const response = await service.getSystemVersion();
    expect(response.latestVersion).toBe("0.0.5+build.1");
    expect(response.updateAvailable).toBe(false);
  });
});

describe("Linux archive updates", () => {
  const fork = {
    platform: "linux",
    arch: "x64",
    tag: "fork-v0.52.0-20261215.2",
    version: "0.52.0",
    source: "c".repeat(40),
    updateVersion: "0.52.0-fork.20261215.2",
  } as const;
  function channel(
    body: unknown,
    calls: FetchCall[],
    arch: "x64" | "arm64" = "x64",
    getLinuxChannel: () => "stable" | "nightly" = () => "stable",
  ) {
    return createAppVersionService({
      getLinuxChannel,
      fork: { ...fork, arch },
      installKind: "npm",
      sourceCommit: null,
      config: { appVersion: "0.52.0", isDevelopment: false },
      fetchImpl: createStubFetch([{ body }], calls),
      logger: testLogger,
    });
  }
  function release(tag: string, arch = "x64") {
    return {
      tag_name: tag,
      draft: false,
      prerelease: false,
      body: "Change summary",
      assets: [
        {
          name: `bb-${tag}-linux-${arch}.tar.gz`,
          size: 100,
          digest: "sha256:" + "1".repeat(64),
        },
      ],
    };
  }
  it("compares numeric revisions, filters missing Linux builds and returns fork release notes", async () => {
    const calls: FetchCall[] = [];
    const tag = "fork-v0.52.0-20261215.10";
    const service = channel(
      [
        release("fork-v0.52.0-20261215.9"),
        release(tag),
        { ...release("fork-v0.52.1-20261217.1"), assets: [] },
        { ...release("fork-v0.53.0-20261217.1"), prerelease: true },
        release("fork-desktop-latest"),
      ],
      calls,
    );
    expect(await service.getSystemVersion()).toMatchObject({
      currentVersion: fork.updateVersion,
      latestVersion: "0.52.0-fork.20261215.10",
      installKind: "fork",
      source: "github",
      updateAvailable: true,
      upgradeCommand: "bb updates app apply",
      forkRelease: { tag, notes: "Change summary" },
    });
    await service.getSystemVersion();
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.github.com/repos/invclaw/aina/releases?per_page=30",
    ]);
  });
  it("selects the newest verified build for each installed architecture", async () => {
    const shared = "fork-v0.52.0-20261215.3";
    const x64 = "fork-v0.52.0-20261215.4";
    const releases = [
      release(x64),
      {
        ...release(shared),
        assets: [...release(shared).assets, ...release(shared, "arm64").assets],
      },
    ];
    expect(
      await channel(releases, [], "arm64").getSystemVersion(),
    ).toMatchObject({
      forkRelease: { tag: shared },
    });
    expect(await channel(releases, [], "x64").getSystemVersion()).toMatchObject(
      {
        forkRelease: { tag: x64 },
      },
    );
    expect(
      await channel([release(x64)], [], "arm64").getSystemVersion(),
    ).toMatchObject({
      updateAvailable: false,
    });
  });
  it("changes feeds immediately and distinguishes a local build from an identically numbered Nightly", async () => {
    const preview = {
      ...release(fork.tag),
      prerelease: true,
      name: "Linux Nightly " + fork.tag,
      target_commitish: "d".repeat(40),
    };
    const calls: FetchCall[] = [];
    let selected: "stable" | "nightly" = "stable";
    const app = channel(
      [
        preview,
        release("fork-v0.52.0-20261215.1"),
        {
          ...preview,
          ...release("fork-v0.52.0-20261215.3"),
          prerelease: true,
          name: "Beta",
        },
      ],
      calls,
      "x64",
      () => selected,
    );
    expect((await app.getSystemVersion()).updateAvailable).toBe(false);
    selected = "nightly";
    expect(await app.getSystemVersion()).toMatchObject({
      updateAvailable: true,
      latestVersion: fork.updateVersion,
      forkRelease: { channel: "nightly", source: preview.target_commitish },
    });
    selected = "stable";
    expect((await app.getSystemVersion()).updateAvailable).toBe(false);
    expect(calls).toHaveLength(3);
    const installed = channel(
      [{ ...preview, target_commitish: fork.source }],
      [],
      "x64",
      () => "nightly",
    );
    expect((await installed.getSystemVersion()).updateAvailable).toBe(false);
  });
  it("backs off on an unavailable feed but allows an explicit retry", async () => {
    const calls: FetchCall[] = [];
    const app = channel([], calls);
    await app.getSystemVersion();
    await app.getSystemVersion();
    expect(calls).toHaveLength(1);
    await app.getSystemVersion({ forceRefresh: true });
    expect(calls).toHaveLength(2);
  });
  it("never offers npm or a downgrade when the feed is absent or behind", async () => {
    for (const body of [
      null,
      [],
      [release("fork-v0.51.0-20261231.1")],
      [release(fork.tag)],
    ]) {
      const calls: FetchCall[] = [];
      expect(await channel(body, calls).getSystemVersion()).toMatchObject({
        source: "github",
        updateAvailable: false,
        upgradeCommand: "bb updates app apply",
      });
      expect(calls).toHaveLength(1);
    }
  });
});
