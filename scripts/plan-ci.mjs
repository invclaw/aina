import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { resolveCiStage } from "./lib/ci-stage.mjs";
import { relatedTests } from "./safari/related.mjs";
import { changedQueryFiles } from "./lib/pr-query-functions.mjs";

const { values } = parseArgs({
  options: {
    stage: { type: "string" },
    full: { type: "boolean", default: false },
    integration: { type: "boolean", default: false },
    base: { type: "string" },
    affected: { type: "string" },
  },
});
const stage = resolveCiStage(values);
values.full = stage === "full";
const fast = stage === "fast";
const shards = JSON.parse(readFileSync("scripts/ci-test-shards.json", "utf8"));
const full = {
  tests: {
    include: shards.tests.map((entry) => ({
      ...entry,
      mobile: matchesFilter("@bb/mobile", entry.filter),
    })),
  },
  "windows-tests": {
    include: shards["windows-tests"].map((entry) => ({
      ...entry,
      mobile: matchesFilter("@bb/mobile", entry.filter),
    })),
  },
  queryFunctions: true,
  foundation: true,
  packaging: true,
  windowsPackaging: true,
  packagingMacos: true,
  providers: true,
  mcpGateway: true,
  forks: true,
  buildFilters: "",
  staticFilters: "",
  buildNeeded: true,
  staticNeeded: true,
  appBuild: true,
  sdkBuild: true,
  renderInvariants: true,
  reason: "Full cross-platform coverage",
};

function matchesFilter(name, filter) {
  const patterns = filter.split(/\s+/u).map((part) => {
    if (!part.startsWith("--filter=")) throw new Error("Unsupported CI filter");
    return part.slice(9).replaceAll("'", "");
  });
  const match = (pattern) =>
    new RegExp(
      `^${pattern
        .split("*")
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
        .join(".*")}$`,
      "u",
    ).test(name);
  const positive = patterns.filter((pattern) => !pattern.startsWith("!"));
  return (
    (positive.length === 0 || positive.some(match)) &&
    !patterns.some(
      (pattern) => pattern.startsWith("!") && match(pattern.slice(1)),
    )
  );
}

function pluginHasApp(name) {
  const manifest = `plugins/${name}/package.json`;
  if (!existsSync(manifest)) return true;
  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  return typeof parsed?.bb?.app === "string";
}

function touchesRenderedClient(path) {
  if (
    /^(?:apps\/app\/|packages\/(?:client-core|core-ui|plugin-sdk|shared-ui|thread-view)\/|tests\/(?:render-invariants|scripted-echo-provider)\/|tests\/integration\/helpers\/)/u.test(
      path,
    )
  ) {
    return true;
  }
  const plugin = /^plugins\/([^/]+)\//u.exec(path);
  return plugin !== null && pluginHasApp(plugin[1]);
}

function touchesWindows(path) {
  return /^(?:apps\/desktop\/|packages\/bb-app\/(?:scripts\/smoke-boot\.mjs|bin\/)|scripts\/fork-release\/windows-)/u.test(
    path,
  );
}

function isStandaloneMaintenancePath(path) {
  return (
    [
      "scripts/check-i18n.mjs",
      "scripts/check-i18n.test.mjs",
      "scripts/i18n-baseline.json",
      "scripts/ci-stage.test.mjs",
      "scripts/daily-security",
      "scripts/daily-security.test.mjs",
      "scripts/upstream-review.mjs",
      "scripts/upstream-review.test.mjs",
      "scripts/ci-status.mjs",
      "scripts/ci-status.test.mjs",
      "scripts/local-ci.mjs",
      "scripts/local-ci.test.mjs",
      "scripts/local-release.mjs",
      "scripts/local-release.test.mjs",
      "scripts/fork-cutover.mjs",
      "scripts/run-resource-isolated",
      ".github/PULL_REQUEST_TEMPLATE.md",
      ".github/workflows/fork-release.yml",
      ".github/workflows/fork-maintenance.yml",
      ".github/workflows/safari-compat.yml",
      ".github/workflows/ci-health.yml",
      ".github/workflows/deploy-telemetry.yml",
      ".github/workflows/deploy-telemetry-db.yml",
    ].includes(path) ||
    /^\.github\/ISSUE_TEMPLATE\/[^/]+\.(?:ya?ml|md)$/u.test(path) ||
    /^(?:scripts\/(?:safari|fork-release)\/|\.bb\/skills\/)/u.test(path)
  );
}

function minimalPlan(reason) {
  return {
    ...full,
    tests: { include: [] },
    "windows-tests": { include: [] },
    foundation: false,
    packaging: false,
    windowsPackaging: false,
    packagingMacos: false,
    providers: false,
    mcpGateway: false,
    forks: false,
    buildNeeded: false,
    staticNeeded: false,
    appBuild: false,
    sdkBuild: false,
    renderInvariants: false,
    reason,
  };
}

function select() {
  if (values.full && !values.base) return full;
  if (!values.base || !values.affected)
    throw new Error("Missing change evidence");
  const changed = execFileSync(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", values.base, "HEAD", "--"],
    { encoding: "utf8", timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
  )
    .split("\0")
    .filter(Boolean);
  const workspace = changed.filter(
    (path) => !/^(?:bb-box\/|\.github\/workflows\/bb-box\.yml$)/u.test(path),
  );
  if (!values.full && changed.length > 0 && workspace.length === 0)
    return minimalPlan("bb box only: checked by its own workflow");
  const prose =
    /^(?:README|CONTRIBUTING|GLOSSARY|AGENTS|CLAUDE|scripts\/safari\/README|docs\/(?:adr\/[^/]+|migration\/[^/]+|plugin-compatibility[^/]*|ROADMAP|VISION|DEVELOPMENT|ci-performance|windows-ci|debugging-and-qa|filing-issues|feature-index|fork-maintenance|cli-guide-and-skill|i18n-guide))\.md$/u;
  const candidates = workspace.filter(
    (path) => !prose.test(path) && !isStandaloneMaintenancePath(path),
  );
  if (!values.full && workspace.length > 0 && candidates.length === 0)
    return {
      ...minimalPlan("Standalone maintenance or documentation"),
      lightweight: true,
    };
  const known =
    /^(?:apps|packages|plugins|examples\/plugins|tests|\.github\/actions\/(?:setup-workspace(?:-tools)?|cache-pnpm))\//u;
  const globalInputs = new Set([
    "scripts/plan-ci.mjs",
    "scripts/ci-test-shards.json",
    ".github/workflows/ci.yml",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "turbo.json",
    "docs/provider-plugin-api.md",
    "docs/api_to_audit.md",
    "docs/lifecycle-diagrams.md",
  ]);
  const globalPaths = candidates.filter((path) => globalInputs.has(path));
  const unmapped = candidates.filter(
    (path) => !known.test(path) && !globalInputs.has(path),
  );
  const paths = candidates.filter(
    (path) => known.test(path) || globalInputs.has(path),
  );
  const result = JSON.parse(readFileSync(values.affected, "utf8"));
  const items = result?.data?.affectedTasks?.items;
  if (!Array.isArray(items) || result.errors?.length)
    throw new Error("Invalid Turbo change query");
  let tasks = items.map((item) => {
    if (
      typeof item?.name !== "string" ||
      typeof item?.package?.name !== "string" ||
      (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/u.test(item.package.name) &&
        item.package.name !== "//")
    )
      throw new Error("Invalid affected task");
    return { name: item.name, package: item.package.name };
  });
  const standalone =
    paths.length > 0 &&
    paths.every(
      (path) =>
        /^(?:apps|packages|plugins)\/[^/]+\/.+\.test\.[cm]?[jt]sx?$/u.test(
          path,
        ) &&
        !/(?:^|\/)(?:helpers|fixtures|__fixtures__|test-helpers|drizzle|plugin-sdk|desktop|db)(?:\/|$)/u.test(
          path,
        ),
    );
  const leaf =
    paths.length > 0 &&
    paths.every(
      (path) =>
        /^(?:apps\/(?:app|web)\/src|plugins\/(?!provider-|mcp-gateway\/)[^/]+\/src)\/.+\.[jt]sx?$/u.test(
          path,
        ) && !/(?:test|helper|fixture|shared)/iu.test(path),
    );
  const narrow = fast && tasks.length > 0 && (standalone || leaf);
  let files = [];
  if (narrow) {
    const dirs = new Set(
      paths.map((path) => path.split("/").slice(0, 2).join("/")),
    );
    const owners = new Set();
    for (const dir of dirs) {
      const manifest = JSON.parse(readFileSync(dir + "/package.json", "utf8"));
      owners.add(manifest.name);
      if (dirs.size === 1 && manifest.scripts?.test?.includes("vitest run"))
        files = relatedTests(
          dir,
          paths.map((path) => path.slice(dir.length + 1)),
        );
    }
    for (const name of owners) {
      if (!tasks.some((task) => task.package === name && task.name === "test"))
        throw new Error("Missing owner test");
    }
    tasks = tasks.filter(
      (task) => owners.has(task.package) && task.name !== "build",
    );
  }
  const tests = new Set(
    tasks.filter((task) => task.name === "test").map((task) => task.package),
  );
  const mcpGateway =
    tests.has("bb-plugin-bb--mcp-gateway") ||
    (tests.has("@bb/server") &&
      paths.some((path) => path.startsWith("packages/"))) ||
    paths.some(
      (path) =>
        path.startsWith("plugins/mcp-gateway/") ||
        path.startsWith("apps/server/src/") ||
        path.startsWith("apps/server/test/helpers/") ||
        [
          "apps/server/package.json",
          "scripts/plan-ci.mjs",
          ".github/workflows/ci.yml",
          "pnpm-lock.yaml",
          "pnpm-workspace.yaml",
        ].includes(path) ||
        /^\.github\/actions\/(?:setup-workspace(?:-tools)?|cache-pnpm)\//u.test(
          path,
        ),
    );
  const windowsAffected = paths.some(touchesWindows);
  if (
    !values.full &&
    paths.some((path) =>
      /^packages\/db\/(?:drizzle|migrations)\//u.test(path),
    ) &&
    !tests.has("@bb/db")
  )
    throw new Error("Migration without database tests");
  if (
    !values.full &&
    paths.some((path) => path.startsWith("packages/plugin-sdk/")) &&
    !tests.has("@get-bb/plugin-sdk")
  )
    throw new Error("Missing SDK checks");
  if (values.full) return { ...full, mcpGateway };
  if (!tasks.length && !globalPaths.length) unmapped.push(...paths);
  const warning = unmapped.length
    ? `Warning — unmapped CI paths ${JSON.stringify(unmapped)}. The agent should map these paths or run and report targeted checks.`
    : "";
  if (warning) console.warn(warning);
  const explain = (reason) => (warning ? reason + ". " + warning : reason);
  if (globalPaths.length > 0) {
    return {
      ...full,
      "windows-tests": windowsAffected
        ? full["windows-tests"]
        : { include: [] },
      foundation: windowsAffected,
      windowsPackaging: windowsAffected,
      packagingMacos: false,
      mcpGateway,
      reason: explain(
        `Full Linux coverage for global inputs ${globalPaths.join(", ")}`,
      ),
    };
  }
  if (unmapped.length && !paths.length && !tasks.length)
    return { ...minimalPlan(explain("Repository checks")), lightweight: true };
  const packagesFor = (names) =>
    [
      ...new Set(
        tasks
          .filter((task) => names.includes(task.name))
          .map((task) => task.package),
      ),
    ].filter((name) => name !== "//");
  const buildPackages = packagesFor(["build"]);
  const staticPackages = packagesFor(["lint", "lint:type-aware", "typecheck"]);
  const filtersFor = (packages) =>
    packages
      .sort()
      .map((name) => `--filter=${name}`)
      .join(" ");
  const uiOnly = paths.every((path) =>
    /^(?:apps\/(?:app|web)\/(?:src|public)\/|packages\/(?:core-ui|shared-ui|thread-view|client-core|mobile-bridge)\/(?:src|test|tests)\/)/u.test(
      path,
    ),
  );
  const appOnly = paths.every((path) =>
    /^apps\/(?:app|web)\/(?:src|public)\//u.test(path),
  );
  const packaging = paths.some((path) =>
    /^(?:apps\/(?:desktop\/|app\/(?:vite\.config|scripts\/|package\.json))|packages\/(?:bb-app|server-archive|plugin-build|bundled-plugins|plugin-sdk|sdk|templates)\/)/u.test(
      path,
    ),
  );
  const matrix = (entries) => ({
    include: entries.flatMap((entry) => {
      const selected = [...tests].filter((name) =>
        matchesFilter(name, entry.filter),
      );
      if (
        files.length &&
        entry.vitestShard &&
        !entry.vitestShard.startsWith("1/")
      )
        return [];
      return selected.length === 0
        ? []
        : [
            {
              ...entry,
              ...(files.length ? { vitestShard: "", testFiles: files } : {}),
              mobile: selected.includes("@bb/mobile"),
              filter: selected
                .sort()
                .map((name) => `--filter=${name}`)
                .join(" "),
            },
          ];
    }),
  });
  return {
    tests: matrix(shards.tests),
    "windows-tests":
      !uiOnly && windowsAffected
        ? matrix(shards["windows-tests"])
        : { include: [] },
    foundation:
      !uiOnly &&
      windowsAffected &&
      shards.foundation.some((name) =>
        tasks.some((task) => task.package === name),
      ),
    packaging: !narrow && packaging,
    windowsPackaging: packaging && windowsAffected,
    packagingMacos: false,
    mcpGateway,
    providers: paths.some((path) =>
      /^(?:plugins\/provider-|packages\/(?:agent-runtime|provider-bridge-))/u.test(
        path,
      ),
    ),
    forks:
      !narrow &&
      (paths.some((path) => path.startsWith("packages/plugin-sdk/")) ||
        (!appOnly &&
          tasks.some((task) => task.package.startsWith("bb-plugin-")))),
    buildNeeded: buildPackages.length > 0,
    staticNeeded: staticPackages.length > 0,
    appBuild: tasks.some(
      (task) => task.package === "@bb/app" && task.name === "build",
    ),
    sdkBuild: tasks.some(
      (task) => task.package === "@get-bb/plugin-sdk" && task.name === "build",
    ),
    renderInvariants: !narrow && paths.some(touchesRenderedClient),
    buildFilters: filtersFor(buildPackages),
    staticFilters: filtersFor(staticPackages),
    reason: explain(
      narrow
        ? "Fast owner checks"
        : `Affected checks for ${paths.length} changed paths`,
    ),
  };
}

try {
  const selection =
    values.integration && !values.full
      ? minimalPlan("Main integration checks")
      : select();
  const queryFunctions =
    values.full ||
    (!values.integration && changedQueryFiles(values.base).length > 0);
  process.stdout.write(`${JSON.stringify({ ...selection, queryFunctions })}\n`);
} catch (error) {
  console.error(
    `Change selection unavailable; running full CI: ${error instanceof Error ? error.message : String(error)}`,
  );
  const fallback = values.full ? full : { ...full, packagingMacos: false };
  process.stdout.write(`${JSON.stringify(fallback)}\n`);
}
