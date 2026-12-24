import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

const SOURCE_EXTS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".mjs",
  ".cjs",
  ".js",
  ".jsx",
];
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "dist-profiling",
  ".turbo",
  ".bundled-runtime",
  "coverage",
  ".git",
]);
const JS_TS_FILE = /\.[cm]?[jt]sx?$/u;
const BENCH_TEST_FILE = /\.bench\.test\.[cm]?[jt]sx?$/u;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/u;
const SETUP_OR_CONFIG_FILE =
  /(?:^|\/)(?:vitest(?:\.[^/]+)?\.config|vitest\.setup|global-setup|setup)\.[cm]?[jt]sx?$/iu;
const SAFE_REL_PATH = /^[a-zA-Z0-9_][a-zA-Z0-9_./-]*\.[cm]?[jt]sx?$/u;

const SPECIFIER_PATTERNS = [
  /(?:^|[\s;])(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']/gu,
  /(?:^|[\s;])import\s*["']([^"']+)["']/gu,
  /(?:^|[^\w$])(?:import|require|vi\.(?:mock|doMock|importActual|importMock))\s*\(\s*["']([^"']+)["']/gu,
];
const META_GLOB_PATTERN =
  /\bimport\.meta\.glob(?:<[^>]*>)?\s*\(\s*(\[[^\]]*\]|["'][^"']+["'])/gu;
const QUOTED_LITERAL = /["']([^"']+)["']/gu;

function isRunnableTestFile(path) {
  return TEST_FILE.test(path) && !BENCH_TEST_FILE.test(path);
}

function toPosix(value) {
  return value.split(sep).join("/");
}

function stripJsonc(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (lineComment) {
      if (ch === "\n") {
        lineComment = false;
        out += ch;
      }
      continue;
    }
    if (blockComment) {
      if (ch === "*" && next === "/") {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && next === "/") {
      lineComment = true;
      i += 1;
    } else if (ch === "/" && next === "*") {
      blockComment = true;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/gu, "$1");
}

function readPackageAliases(dir) {
  const aliases = [];
  const tsconfigPath = join(dir, "tsconfig.json");
  if (!existsSync(tsconfigPath)) return aliases;
  try {
    const parsed = JSON.parse(stripJsonc(readFileSync(tsconfigPath, "utf8")));
    const paths = parsed?.compilerOptions?.paths;
    if (!paths || typeof paths !== "object") return aliases;
    for (const [pattern, targets] of Object.entries(paths)) {
      if (!Array.isArray(targets)) continue;
      for (const rawTarget of targets) {
        if (typeof rawTarget !== "string") continue;
        const normalizedTarget = posix.normalize(
          rawTarget.replace(/^\.\//u, ""),
        );
        if (
          normalizedTarget === ".." ||
          normalizedTarget.startsWith("../") ||
          normalizedTarget.startsWith("/")
        ) {
          continue;
        }
        if (pattern.endsWith("/*") && normalizedTarget.endsWith("/*")) {
          aliases.push({
            exact: false,
            prefix: pattern.slice(0, -1),
            target: normalizedTarget.slice(0, -1),
          });
        } else if (!pattern.includes("*") && !normalizedTarget.includes("*")) {
          aliases.push({
            exact: true,
            prefix: pattern,
            target: normalizedTarget,
          });
        }
      }
    }
  } catch {}
  return aliases;
}

function collectPackageFiles(dir) {
  const allJsTs = [];
  const allTests = [];
  const walk = (current) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(current, entry.name));
        continue;
      }
      if (!entry.isFile() || !JS_TS_FILE.test(entry.name)) continue;
      const rel = toPosix(relative(dir, join(current, entry.name)));
      allJsTs.push(rel);
      if (isRunnableTestFile(entry.name)) allTests.push(rel);
    }
  };
  walk(dir);
  return { allJsTs, allTests };
}

function resolveSpecifier(fromRel, spec, fileSet, aliases) {
  const cleanSpec = spec.split(/[?#]/u)[0];
  let base = null;
  if (cleanSpec.startsWith("./") || cleanSpec.startsWith("../")) {
    base = posix.normalize(posix.join(posix.dirname(fromRel), cleanSpec));
  } else {
    for (const alias of aliases) {
      if (alias.exact && cleanSpec === alias.prefix) {
        base = alias.target;
        break;
      }
      if (!alias.exact && cleanSpec.startsWith(alias.prefix)) {
        base = posix.normalize(
          alias.target + cleanSpec.slice(alias.prefix.length),
        );
        break;
      }
    }
  }
  if (!base || base === ".." || base.startsWith("../")) return null;
  if (fileSet.has(base)) return base;
  const withoutJs = base.replace(/\.[cm]?jsx?$/u, "");
  for (const ext of SOURCE_EXTS) {
    const candidate = withoutJs + ext;
    if (fileSet.has(candidate)) return candidate;
  }
  for (const ext of SOURCE_EXTS) {
    const candidate = `${base}/index${ext}`;
    if (fileSet.has(candidate)) return candidate;
  }
  return null;
}

function globToRegExp(glob) {
  let regex = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 2;
        } else {
          regex += ".*";
          i += 1;
        }
      } else {
        regex += "[^/]*";
      }
    } else if (ch === "?") {
      regex += "[^/]";
    } else if (ch === "{") {
      const close = glob.indexOf("}", i + 1);
      if (close > i) {
        const parts = glob
          .slice(i + 1, close)
          .split(",")
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
        regex += `(?:${parts.join("|")})`;
        i = close;
      } else {
        regex += "\\{";
      }
    } else {
      regex += ch.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    }
  }
  return new RegExp(`${regex}$`, "u");
}

function addReverseEdge(reverse, target, importer) {
  if (!target || target === importer) return;
  let importers = reverse.get(target);
  if (!importers) {
    importers = new Set();
    reverse.set(target, importers);
  }
  importers.add(importer);
}

function buildReverseImportGraph(dir, allJsTs, fileSet, aliases) {
  const reverse = new Map();
  for (const rel of allJsTs) {
    let source;
    try {
      source = readFileSync(join(dir, rel), "utf8");
    } catch {
      continue;
    }
    for (const pattern of SPECIFIER_PATTERNS) {
      pattern.lastIndex = 0;
      for (const match of source.matchAll(pattern)) {
        const spec = match[1];
        if (!spec) continue;
        const target = resolveSpecifier(rel, spec, fileSet, aliases);
        addReverseEdge(reverse, target, rel);
      }
    }
    META_GLOB_PATTERN.lastIndex = 0;
    for (const match of source.matchAll(META_GLOB_PATTERN)) {
      QUOTED_LITERAL.lastIndex = 0;
      for (const literal of match[1].matchAll(QUOTED_LITERAL)) {
        const rawGlob = literal[1];
        if (!rawGlob || rawGlob.startsWith("!")) continue;
        if (!rawGlob.startsWith("./") && !rawGlob.startsWith("../")) continue;
        const normalized = posix.normalize(
          posix.join(posix.dirname(rel), rawGlob),
        );
        if (normalized === ".." || normalized.startsWith("../")) continue;
        const matcher = globToRegExp(normalized);
        for (const candidate of allJsTs) {
          if (matcher.test(candidate)) addReverseEdge(reverse, candidate, rel);
        }
      }
    }
  }
  return reverse;
}

function siblingAndSuffixTests(rel, allTests) {
  const dirName = posix.dirname(rel);
  const baseName = posix.basename(rel);
  const stem = baseName.replace(/\.[^.]+$/u, "");
  const dirs = new Set([dirName]);
  if (dirName === ".") {
    dirs.add("__tests__");
    dirs.add("test");
  } else {
    dirs.add(`${dirName}/__tests__`);
  }
  if (rel.startsWith("src/")) {
    const mirrored = dirName === "src" ? "test" : `test/${dirName.slice(4)}`;
    dirs.add(mirrored);
    dirs.add(dirName === "src" ? "__tests__" : `__tests__/${dirName.slice(4)}`);
  }
  const matches = [];
  for (const testRel of allTests) {
    if (!dirs.has(posix.dirname(testRel))) continue;
    const testBase = posix.basename(testRel);
    const testStem = testBase.replace(TEST_FILE, "");
    if (testStem === stem || testStem.startsWith(`${stem}.`)) {
      matches.push(testRel);
    }
  }
  return matches;
}

export function relatedTests(
  dir,
  paths,
  { maxRatio = 0.5, maxFiles = 250, minSuiteSizeForRatio = 20 } = {},
) {
  if (!Array.isArray(paths) || paths.length === 0) return [];
  const normalized = [];
  for (const raw of paths) {
    const rel = toPosix(String(raw));
    if (
      !SAFE_REL_PATH.test(rel) ||
      rel.split("/").includes("..") ||
      BENCH_TEST_FILE.test(rel) ||
      SETUP_OR_CONFIG_FILE.test(rel) ||
      !existsSync(join(dir, rel))
    ) {
      return [];
    }
    normalized.push(rel);
  }

  const tests = new Set();
  const nonTestPaths = [];
  for (const rel of normalized) {
    if (isRunnableTestFile(rel)) tests.add(rel);
    else nonTestPaths.push(rel);
  }
  if (nonTestPaths.length === 0) return [...tests].sort();

  const { allJsTs, allTests } = collectPackageFiles(dir);
  if (allTests.length === 0) return [];
  const fileSet = new Set(allJsTs);
  const aliases = readPackageAliases(dir);
  const reverse = buildReverseImportGraph(dir, allJsTs, fileSet, aliases);

  for (const rel of nonTestPaths) {
    const matchedForPath = new Set(siblingAndSuffixTests(rel, allTests));
    const visited = new Set([rel]);
    const queue = [rel];
    while (queue.length > 0) {
      const current = queue.shift();
      const importers = reverse.get(current);
      if (!importers) continue;
      for (const importer of importers) {
        if (visited.has(importer)) continue;
        visited.add(importer);
        if (isRunnableTestFile(importer)) matchedForPath.add(importer);
        queue.push(importer);
      }
    }
    if (matchedForPath.size === 0) return [];
    for (const testRel of matchedForPath) tests.add(testRel);
  }

  if (
    allTests.length >= minSuiteSizeForRatio &&
    (tests.size > maxFiles ||
      tests.size > Math.floor(allTests.length * maxRatio))
  ) {
    return [];
  }

  return [...tests].sort();
}
