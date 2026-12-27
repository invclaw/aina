import { execFileSync } from "node:child_process";

export const MAPPING_FILE = "scripts/ci-path-mappings.json";
export const GUIDELINES = "docs/ci-selector-guidelines.md";
const DATA_CATEGORIES = ["docs", "maintenance", "repository"];
export const CATEGORY_CHECKS = {
  "bb-box": "the bb-box workflow",
  docs: "formatting and repository checks",
  maintenance: "formatting, maintenance fixtures and repository checks",
  repository: "Turbo-affected tasks and repository checks",
  workspace: "Turbo-affected tasks and the path-based checks",
  global: "full Linux coverage",
};

const BB_BOX = /^(?:bb-box\/|\.github\/workflows\/bb-box\.yml$)/u;
const GLOBAL_INPUTS = new Set([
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
const PROSE =
  /^(?:README|CONTRIBUTING|GLOSSARY|AGENTS|CLAUDE|scripts\/safari\/README|docs\/(?:adr\/[^/]+|migration\/[^/]+|plugin-compatibility[^/]*|ROADMAP|VISION|DEVELOPMENT|ci-performance|ci-selector-guidelines|windows-ci|debugging-and-qa|filing-issues|feature-index|fork-maintenance|cli-guide-and-skill|i18n-guide))\.md$/u;
const MAINTENANCE_FILES = new Set([
  MAPPING_FILE,
  "scripts/check-i18n.mjs",
  "scripts/check-i18n.test.mjs",
  "scripts/check-product-name.mjs",
  "scripts/check-product-name.test.mjs",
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
]);
const MAINTENANCE =
  /^(?:\.github\/ISSUE_TEMPLATE\/[^/]+\.(?:ya?ml|md)|(?:scripts\/(?:safari|fork-release)|\.bb\/skills)\/.+)$/u;
const WORKSPACE_ACTION =
  /^\.github\/actions\/(?:setup-workspace(?:-tools)?|cache-pnpm)\//u;
const PROTECTED_REPOSITORY = new Set([
  "scripts/lib/ci-paths.mjs",
  "scripts/check-ci-mappings.mjs",
  "scripts/ci-check-runner.mjs",
  "scripts/ci-comparison-base.mjs",
  "scripts/ci-dependencies-changed.mjs",
  "scripts/ci-mappings.test.mjs",
  "scripts/ci-run-mode.sh",
  "scripts/lib/ci-checks.mjs",
  "scripts/lib/ci-execute.mjs",
  "scripts/lib/ci-stage.mjs",
  "scripts/resolve-vitest-tests.mjs",
  ".github/workflows/ci-script-tests.yml",
]);
const CONTRACT_TESTED = new Set([
  MAPPING_FILE,
  "scripts/lib/ci-paths.mjs",
  "scripts/check-ci-mappings.mjs",
  "scripts/ci-check-runner.mjs",
  "scripts/ci-comparison-base.mjs",
  "scripts/ci-dependencies-changed.mjs",
  "scripts/ci-run-mode.sh",
  "scripts/lib/ci-checks.mjs",
  "scripts/lib/ci-execute.mjs",
  "scripts/lib/ci-stage.mjs",
  "scripts/local-ci.mjs",
  "scripts/safari/push.mjs",
  "scripts/safari/related.mjs",
  "scripts/resolve-vitest-tests.mjs",
  ".github/workflows/ci-script-tests.yml",
]);
const TOO_BROAD = new Set([
  "scripts/",
  "scripts/lib/",
  "docs/",
  ".github/",
  ".github/actions/",
  ".github/workflows/",
]);
const DOCUMENT = /(?:^|\/)LICENSE$|\.(?:md|txt|png|jpe?g|gif|webp|svg)$/u;

export class CiSelectionError extends Error {
  constructor(code, detail) {
    super(`${code}\n${detail}`);
    this.code = code;
  }
}

export function isBbBoxPath(path) {
  return BB_BOX.test(path);
}

export function isWorkspaceSource(path) {
  return /^(?:apps|packages|plugins|examples\/plugins|tests)\//u.test(path);
}

export function needsContractTests(path) {
  return CONTRACT_TESTED.has(path);
}

function builtinCategory(path) {
  if (BB_BOX.test(path)) return "bb-box";
  if (GLOBAL_INPUTS.has(path)) return "global";
  if (PROSE.test(path)) return "docs";
  if (MAINTENANCE_FILES.has(path) || MAINTENANCE.test(path))
    return "maintenance";
  if (isWorkspaceSource(path) || WORKSPACE_ACTION.test(path))
    return "workspace";
  if (PROTECTED_REPOSITORY.has(path)) return "repository";
  return null;
}

export const matches = (rule, path) =>
  rule.path.endsWith("/") ? path.startsWith(rule.path) : path === rule.path;
const ruleName = (rule) => `${rule.category}:${rule.path}`;

export function classifyPath(path, rules) {
  const builtin = builtinCategory(path);
  if (builtin) return { path, category: builtin, rule: "built-in" };
  const rule = rules.find((entry) => matches(entry, path));
  return rule
    ? { path, category: rule.category, rule: ruleName(rule) }
    : { path, category: null, rule: null };
}

function invalid(problems) {
  return new CiSelectionError(
    "CI_MAPPING_INVALID",
    [
      ...problems,
      `Mapping data: ${MAPPING_FILE}`,
      `Read ${GUIDELINES} before editing mappings.`,
      "Routine changes may only add rules. Report a proposed coverage reduction to the user; do not work around this check.",
    ].join("\n"),
  );
}

export function parseMappings(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw invalid([`Mapping data is not valid JSON: ${error.message}`]);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data))
    throw invalid(["Mapping data must be an object of category path lists"]);
  const rules = [];
  const problems = [];
  for (const [category, paths] of Object.entries(data)) {
    if (!DATA_CATEGORIES.includes(category) || !Array.isArray(paths)) {
      problems.push(
        `Unsupported key ${JSON.stringify(category)}; use lists under ${DATA_CATEGORIES.join(", ")}`,
      );
      continue;
    }
    for (const path of paths) {
      if (
        typeof path !== "string" ||
        !path ||
        /[*?!{}[\]\\]/u.test(path) ||
        path.startsWith("/") ||
        path.split("/").some((part) => part === "." || part === "..") ||
        path.includes("//")
      )
        problems.push(
          `Not an exact path or directory: ${JSON.stringify(path)}`,
        );
      else if (TOO_BROAD.has(path))
        problems.push(`Directory rule is too broad: ${path}`);
      else rules.push({ category, path });
    }
  }
  for (const [index, rule] of rules.entries()) {
    for (const other of rules.slice(index + 1)) {
      if (matches(rule, other.path) || matches(other, rule.path))
        problems.push(
          `Duplicate or conflicting rules: ${ruleName(rule)} and ${ruleName(other)}`,
        );
    }
  }
  if (problems.length) throw invalid(problems);
  return rules;
}

export function createGit(cwd) {
  return (...args) => {
    try {
      return execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        timeout: 30_000,
        maxBuffer: 16 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      throw new CiSelectionError(
        "CI_EVIDENCE_INVALID",
        [
          `git ${args.join(" ")} failed: ${String(error.stderr || error.message).trim()}`,
          "Fetch the missing history or fix the comparison base, then retry. Do not edit path mappings for this error.",
        ].join("\n"),
      );
    }
  };
}

const split = (output) => output.split("\0").filter(Boolean);

export function treeFiles(git, ref) {
  return split(git("ls-tree", "-r", "-z", "--name-only", ref, "--"));
}

export function mappingsAt(git, ref) {
  if (!git("ls-tree", "--name-only", ref, "--", MAPPING_FILE).trim())
    return null;
  return parseMappings(git("show", `${ref}:${MAPPING_FILE}`));
}

function validateRules(rules, baseRules, headFiles, changed) {
  const problems = [];
  const known = new Set(baseRules.map(ruleName));
  const candidates = [...new Set([...headFiles, ...changed])];
  for (const rule of rules) {
    const targets = candidates.filter((path) => matches(rule, path));
    if (!known.has(ruleName(rule)) && !targets.length)
      problems.push(`Rule target does not exist: ${ruleName(rule)}`);
    const covered = [rule.path, ...targets].filter(builtinCategory);
    if (covered.length)
      problems.push(
        `Rule ${ruleName(rule)} overrides protected built-in coverage of ${covered.slice(0, 5).join(", ")}`,
      );
    const executable = targets.filter((path) => !DOCUMENT.test(path));
    if (rule.category === "docs" && executable.length)
      problems.push(
        `Rule ${ruleName(rule)} labels non-document files as docs: ${executable.slice(0, 5).join(", ")}`,
      );
  }
  const current = new Set(rules.map(ruleName));
  for (const rule of baseRules) {
    if (current.has(ruleName(rule))) continue;
    const lost = headFiles.filter(
      (path) => matches(rule, path) && !builtinCategory(path),
    );
    if (lost.length)
      problems.push(
        `Removed or changed rule ${ruleName(rule)} still covers ${lost.slice(0, 5).join(", ")}`,
      );
  }
  if (problems.length) throw invalid(problems);
}

function mappingRequired(paths, base, head) {
  return new CiSelectionError(
    "CI_MAPPING_REQUIRED",
    [
      "No rule classifies these changed paths, so required checks are unknown:",
      ...paths.map((path) => `  ${path}`),
      `Read ${GUIDELINES} before editing mappings.`,
      `Mapping data: ${MAPPING_FILE}`,
      "Tests: scripts/ci-mappings.test.mjs, packages/scripts/test/ci-selection.test.mjs",
      `Recheck (after committing the rule): node scripts/check-ci-mappings.mjs --base ${base} --head ${head}`,
      "Inspect the impact and reuse or extend an existing rule where appropriate.",
      "Preserve required checks. Add positive and negative regression tests.",
      "Compare the plans before and after the change, then resume the feature.",
      "Do not ignore files, weaken coverage or force full CI to bypass this error.",
      "Resolve routine gaps autonomously. Default to repository. Explain any maintenance classification at delivery.",
      "Keep existing coverage. Report any proposed reduction separately.",
    ].join("\n"),
  );
}

export function checkMappings({ cwd = process.cwd(), base, head = "HEAD" }) {
  if (!base)
    throw new CiSelectionError(
      "CI_EVIDENCE_INVALID",
      "Missing comparison base. Provide the base commit; do not edit path mappings for this error.",
    );
  const git = createGit(cwd);
  const changed = split(
    git("diff", "--name-only", "--no-renames", "-z", base, head, "--"),
  );
  const previous = mappingsAt(git, base);
  const next = mappingsAt(git, head);
  if (previous && !next) throw invalid([`${MAPPING_FILE} was removed`]);
  const rules = next ?? [];
  const headFiles = treeFiles(git, head);
  validateRules(rules, previous ?? [], headFiles, changed);
  const present = new Set(headFiles);
  const entries = changed.map((path) =>
    classifyPath(
      path,
      present.has(path) ? rules : [...rules, ...(previous ?? [])],
    ),
  );
  const unmapped = entries.filter((entry) => !entry.category);
  if (unmapped.length)
    throw mappingRequired(
      unmapped.map((entry) => entry.path),
      base,
      head,
    );
  return entries;
}
