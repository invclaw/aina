import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { parseArgs } from "node:util";
import { scheduleStatus } from "./ci-schedule.mjs";
import { resolveCiStage } from "./lib/ci-stage.mjs";
import { changedQueryFiles } from "./lib/pr-query-functions.mjs";
import {
  CiSelectionError,
  checkMappings,
  needsContractTests,
} from "./lib/ci-paths.mjs";

const { values } = parseArgs({
  options: {
    stage: { type: "string" },
    full: { type: "boolean", default: false },
    integration: { type: "boolean", default: false },
    base: { type: "string" },
    affected: { type: "string" },
    "schedule-state": { type: "string" },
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

function testMatrix(entries, tests, files = [], owner, vitestSelection = null) {
  return {
    include: entries.flatMap((entry) => {
      const selected = [...tests].filter((name) =>
        matchesFilter(name, entry.filter),
      );
      const ownerOnly = selected.length === 1 && selected[0] === owner;
      const filterFiles = files.length > 0 && ownerOnly;
      const pendingVitest =
        Boolean(vitestSelection) &&
        ownerOnly &&
        vitestSelection.owner === owner;
      if (
        (filterFiles || pendingVitest) &&
        entry.vitestShard &&
        !entry.vitestShard.startsWith("1/")
      )
        return [];
      return selected.length === 0
        ? []
        : [
            {
              ...entry,
              ...(filterFiles ? { vitestShard: "", testFiles: files } : {}),
              ...(pendingVitest ? { vitestShard: "", vitestSelection } : {}),
              mobile: selected.includes("@bb/mobile"),
              filter: selected
                .sort()
                .map((name) => `--filter=${name}`)
                .join(" "),
            },
          ];
    }),
  };
}

function missingCheck(detail) {
  return new CiSelectionError(
    "CI_REQUIRED_CHECK_MISSING",
    `${detail}\nFix the Turbo task graph or selection logic. The changed paths are already classified; do not edit path mappings for this error.`,
  );
}

function hasDeleteOrRename(base, targetPaths) {
  if (!base || !targetPaths.length) return false;
  const output = execFileSync(
    "git",
    [
      "diff",
      "--name-status",
      "--no-renames",
      "-z",
      base,
      "HEAD",
      "--",
      ...targetPaths,
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const tokens = output.split("\0").filter(Boolean);
  for (let index = 0; index < tokens.length; index += 2) {
    const status = tokens[index];
    if (status.startsWith("D") || status.startsWith("R")) return true;
  }
  return false;
}

function readScheduleFileSelection(stateDir) {
  if (!stateDir) {
    return { allowed: false, reason: "no trusted schedule state provided" };
  }
  const status = scheduleStatus(stateDir);
  if (!status.missing && !status.nightlyMissing) {
    return { allowed: true, reason: null };
  }
  const gaps = [
    ...(status.missing ? ["poll missing or stale"] : []),
    ...(status.nightlyMissing ? ["nightly slot not covered"] : []),
  ];
  return { allowed: false, reason: gaps.join(", ") };
}

function resolveCommitSha(ref) {
  return execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], {
    encoding: "utf8",
  }).trim();
}

function manifestOf(dir) {
  const path = `${dir}/package.json`;
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

function touchesPluginRuntime(dir, manifest, paths) {
  return (
    dir.startsWith("plugins/") &&
    [manifest?.bb?.server, manifest?.bb?.host].some(
      (entry) =>
        typeof entry === "string" && paths.includes(posix.join(dir, entry)),
    )
  );
}

function select() {
  if (values.full && !values.base) return full;
  const entries = checkMappings({ base: values.base, head: "HEAD" });
  if (!values.affected) throw new Error("Missing Turbo change query");
  const changed = entries.map((entry) => entry.path);
  const workspace = entries.filter((entry) => entry.category !== "bb-box");
  if (!values.full && changed.length > 0 && workspace.length === 0)
    return minimalPlan("bb box only: checked by its own workflow");
  const contractPaths = changed.filter(needsContractTests);
  const contractTests = contractPaths.length ? ["@bb/scripts"] : [];
  const withContract = (reason) =>
    contractPaths.length
      ? `${reason}. Selection contract tests required by ${contractPaths.join(", ")}`
      : reason;
  const candidates = workspace.filter(
    (entry) => !["docs", "maintenance"].includes(entry.category),
  );
  const pathsIn = (...categories) =>
    candidates
      .filter((entry) => categories.includes(entry.category))
      .map((entry) => entry.path);
  const globalPaths = pathsIn("global");
  const repositoryPaths = pathsIn("repository");
  const paths = pathsIn("workspace", "global");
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
  const rootLint =
    workspace.some((entry) => entry.category !== "docs") &&
    tasks.some(
      (task) => task.package === "//" && task.name === "lint:type-aware",
    );
  if (!values.full && workspace.length > 0 && candidates.length === 0)
    return {
      ...minimalPlan(withContract("Standalone maintenance or documentation")),
      tests: testMatrix(shards.tests, new Set(contractTests)),
      lightweight: true,
      staticNeeded: rootLint,
      staticFilters: rootLint ? "--filter=//" : "",
    };
  const serverTasks = new Map(
    items
      .filter((item) => item.package.name === "@bb/server")
      .map((item) => [item.name, item.reason?.__typename]),
  );
  const isStandaloneTest = (path) =>
    /^(?:apps|packages|plugins)\/[^/]+\/.+\.test\.[cm]?[jt]sx?$/u.test(path) &&
    !/(?:^|\/)(?:helpers|fixtures|__fixtures__|test-helpers|drizzle|plugin-sdk|desktop|db)(?:\/|$)/u.test(
      path,
    );
  const isLeafSource = (path) =>
    /^(?:apps\/(?:app|web)\/src|plugins\/(?!provider-|mcp-gateway\/)[^/]+\/src)\/.+\.[jt]sx?$/u.test(
      path,
    ) &&
    !/(?:^|\/)(?:helpers?|fixtures?|__fixtures__|shared|test-helpers)(?:\/|$)|(?:^|\/)(?:test|helper|fixture|shared)[.-]|\.(?:test|spec|helpers?|fixtures?)\./iu.test(
      path,
    );
  const standalone = paths.length > 0 && paths.every(isStandaloneTest);
  const leaf =
    paths.length > 0 &&
    paths.every(
      (path) =>
        isLeafSource(path) ||
        (isStandaloneTest(path) &&
          /^(?:apps\/(?:app|web)\/|plugins\/(?!provider-|mcp-gateway\/)[^/]+\/)/u.test(
            path,
          )),
    );
  const dirs = [
    ...new Set(paths.map((path) => path.split("/").slice(0, 2).join("/"))),
  ];
  const manifests = dirs.map(manifestOf);
  const owners = new Set(
    manifests.flatMap((manifest) => (manifest ? [manifest.name] : [])),
  );
  const narrow =
    fast &&
    tasks.length > 0 &&
    !repositoryPaths.length &&
    (standalone || leaf) &&
    manifests.every((manifest) => manifest?.scripts?.test);
  let files = [];
  let vitestSelection = null;
  const notes = [];
  if (narrow) {
    for (const name of owners) {
      if (!tasks.some((task) => task.package === name && task.name === "test"))
        throw missingCheck(`Turbo selected no test task for owner ${name}`);
    }
    const keepServer =
      !standalone &&
      (serverTasks.has("test:harness") ||
        dirs.some((dir, i) => touchesPluginRuntime(dir, manifests[i], paths)));
    tasks = tasks.filter(
      (task) =>
        (owners.has(task.package) && task.name !== "build") ||
        (keepServer && task.package === "@bb/server" && task.name === "test"),
    );
    if (dirs.length === 1 && manifests[0].scripts.test.includes("vitest run")) {
      const relPaths = [
        ...new Set(paths.map((path) => path.slice(dirs[0].length + 1))),
      ].sort();
      if (hasDeleteOrRename(values.base, paths)) {
        notes.push(
          `Deleted or renamed files in ${dirs[0]}; running whole owner package ${manifests[0].name}`,
        );
      } else if (standalone) {
        files = relPaths;
      } else {
        const schedule = readScheduleFileSelection(values["schedule-state"]);
        if (schedule.allowed) {
          const baseSha = resolveCommitSha(values.base);
          const directTests = relPaths.filter((rel) =>
            isStandaloneTest(`${dirs[0]}/${rel}`),
          );
          vitestSelection = {
            dir: dirs[0],
            owner: manifests[0].name,
            baseSha,
            ...(directTests.length ? { directTests } : {}),
          };
          notes.push(
            `Vitest file selection deferred until installed environment for ${manifests[0].name} (base ${baseSha.slice(0, 10)})`,
          );
        } else {
          notes.push(
            `File-level selection disabled (${schedule.reason}); running whole owner package ${manifests[0].name}`,
          );
        }
      }
    } else {
      notes.push(
        `No single Vitest owner package for ${paths.join(", ")}; running whole owner packages`,
      );
    }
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
    throw missingCheck(
      "Database migration changed without @bb/db tests selected",
    );
  if (
    !values.full &&
    paths.some((path) => path.startsWith("packages/plugin-sdk/")) &&
    !tests.has("@get-bb/plugin-sdk")
  )
    throw missingCheck(
      "Plugin SDK changed without @get-bb/plugin-sdk tests selected",
    );
  if (values.full) return { ...full, mcpGateway };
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
      reason: `Full Linux coverage for global inputs ${globalPaths.join(", ")}`,
    };
  }
  if (!tasks.length) {
    if (paths.length)
      notes.push(
        `No Turbo task for ${paths.join(", ")}; repository checks only`,
      );
    else if (repositoryPaths.length)
      return {
        ...minimalPlan(withContract("Repository checks")),
        tests: testMatrix(shards.tests, new Set(contractTests)),
        lightweight: true,
      };
  }
  const propagated = [...tests].filter((name) => !owners.has(name)).sort();
  if (propagated.length)
    notes.push(`Dependency propagation tests ${propagated.join(", ")}`);
  let skipServerHarness = false;
  if (
    fast &&
    tests.has("@bb/server") &&
    !standalone &&
    !repositoryPaths.length &&
    serverTasks.get("test") === "TaskFileChanged" &&
    serverTasks.get("test:inputs") === "TaskAllChanged" &&
    !serverTasks.has("test:harness") &&
    !hasDeleteOrRename(values.base, paths)
  ) {
    const schedule = readScheduleFileSelection(values["schedule-state"]);
    skipServerHarness = schedule.allowed;
    notes.push(
      skipServerHarness
        ? "Running regular server tests including cross-plugin tools; Turbo reports no harness impact"
        : `Running all server tests (${schedule.reason})`,
    );
  }
  for (const name of contractTests) tests.add(name);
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
  if (rootLint) staticPackages.push("//");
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
  return {
    ...(skipServerHarness ? { skipServerHarness } : {}),
    tests: testMatrix(
      shards.tests,
      tests,
      files,
      manifests[0]?.name,
      vitestSelection,
    ),
    "windows-tests":
      !uiOnly && windowsAffected
        ? testMatrix(
            shards["windows-tests"],
            tests,
            files,
            manifests[0]?.name,
            vitestSelection,
          )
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
    reason: withContract(
      narrow
        ? "Fast owner checks"
        : `Affected checks for ${paths.length + repositoryPaths.length} changed paths`,
    ),
    ...(notes.length ? { notes } : {}),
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
    error instanceof CiSelectionError
      ? error.message
      : `CI_EVIDENCE_INVALID\n${error instanceof Error ? error.message : String(error)}\nFix the Turbo query or checkout, then retry. Do not edit path mappings for this error.`,
  );
  process.exitCode = 1;
}
