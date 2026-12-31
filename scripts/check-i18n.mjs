#!/usr/bin/env node
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = dirname(SCRIPT_DIR);
const require = createRequire(join(REPO_ROOT, "package.json"));
const ts = require("typescript");

const EXCLUDED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "generated",
  "bundled-types",
  "__fixtures__",
  "__snapshots__",
  "test",
  "tests",
  "testing",
  "e2e",
  ".turbo",
  ".vite",
  "stories",
]);

const EXCLUDED_FILE_RE =
  /\.(test|spec|stories)\.[cm]?[jt]sx?$|\/fixtures\.[jt]sx?$|\.snap$|\.d\.ts$/u;

const NON_UI_JSX_ELEMENTS = new Set([
  "code",
  "pre",
  "kbd",
  "style",
  "script",
  "svg",
  "path",
  "title",
]);

const VISIBLE_JSX_ATTRS = new Set([
  "placeholder",
  "aria-label",
  "aria-roledescription",
  "aria-description",
  "aria-valuetext",
  "alt",
  "title",
  "label",
  "description",
  "submitLabel",
  "confirmLabel",
  "cancelLabel",
  "emptyText",
  "mobileTitle",
  "hint",
]);

const COPY_NAME_RE =
  /(?:[a-z](?:Label|Message|Tooltip|Placeholder|Title|(?<!EnterKey|enterKey)Hint|Reason|Alt)|^(?:placeholder|tooltip))$/u;
const COPY_JSX_ATTRS = new Set([
  "message",
  "detail",
  "note",
  "summary",
  "heading",
  "error",
  "badge",
  "tooltip",
]);
const COPY_FUNCTION_RE =
  /(?:Label|(?<!For)Message|Tooltip|Placeholder|Title|Hint|Reason|Description|(?<!Search)Text|Copy)$/u;
const ERROR_SETTER_RE = /^(?:set|show)(?:[A-Z]\w*)?(?:Error|Message)$/u;

const TOAST_OBJECT_NAMES = new Set(["toast", "appToast"]);
const TOAST_METHODS = new Set([
  "error",
  "success",
  "info",
  "warning",
  "message",
  "loading",
]);

const LOCALE_INFRASTRUCTURE = new Set([
  "apps/app/src/hooks/useAppLocale.ts",
  "apps/app/src/lib/i18n/i18next.ts",
  "apps/app/src/lib/i18n/create-namespace.ts",
  "apps/app/src/lib/i18n/preload-locale.ts",
  "apps/app/src/lib/i18n/onboarding-messages.ts",
  "apps/app/src/lib/i18n/settings-messages.ts",
  "apps/app/src/components/plugin/plugins-i18n.ts",
  "apps/app/src/lib/command-palette/palette-i18n.ts",
  "apps/app/src/lib/plugin-locales.ts",
  "apps/app/src/lib/relative-time.ts",
]);

const LOCALE_TAG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u;
const MAX_PLUGIN_LOCALE_BYTES = 128 * 1024;
const ALLOWED_PLUGIN_LOCALE_SECTIONS = new Set([
  "manifest",
  "themes",
  "commands",
  "settings",
  "navPanels",
  "sidebarFooter",
]);
const KNOWN_EXTRA_CORE_NAMESPACES = new Set([
  "palette-groups",
  "palette-command-labels",
  "palette-command-descriptions",
  "plugins-categories",
  "plugins-archetypes",
  "plugins-utilities",
]);

const PLUGIN_REGISTRATION_SECTIONS = new Map([
  ["settings.define", "settings"],
  ["commands.register", "commands"],
  ["composer.experimental_registerCommand", "commands"],
  ["slots.navPanel", "navPanels"],
]);

const EXTERNAL_CORE_EN_NAMESPACE_SOURCES = new Map([
  [
    "thread-timeline",
    {
      path: "packages/thread-view/src/timeline-text.ts",
      exportName: "EN_TIMELINE_TEXT",
    },
  ],
]);

const TECHNICAL_TOKEN_RE =
  /^(?:https?:\/\/|mailto:|\/[A-Za-z0-9_./:-]*|[A-Za-z0-9_.-]+\.[A-Za-z0-9_.-]+|\$[A-Za-z0-9_]+|#[0-9A-Fa-f]{3,8}|[A-Z0-9_./:+=-]{1,12}|(?:Cmd|Ctrl|Alt|Opt|Shift|Enter|Esc|Tab|Space|Meta)(?:\+[A-Za-z0-9]+)*|bb|aina|Git|GitHub|SSH|HTTPS|HTTP|URL|API|CLI|MCP|JSON|YAML|HTML|CSS|JS|TS|SQL|PR|ID|OS|UI|UX|AI|LLM|OAuth|Token|localhost|127\.0\.0\.1|UTF-8|POSIX|Ctrl|Cmd|Shift|Alt|px|ms|KB|MB|GB)$/u;

function toPosix(relPath) {
  return relPath.split(sep).join("/");
}

function collectFiles(rootDir, dirPath, predicate) {
  if (!existsSync(dirPath)) return [];
  const results = [];
  const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    if (
      EXCLUDED_DIRS.has(entry.name) ||
      entry.name.startsWith(".bundled-stage-")
    )
      continue;
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(rootDir, fullPath, predicate));
    } else if (entry.isFile()) {
      const rel = toPosix(relative(rootDir, fullPath));
      if (!EXCLUDED_FILE_RE.test(rel) && predicate(rel, fullPath)) {
        results.push({ rel, fullPath });
      }
    }
  }
  return results;
}

function parseSource(fullPath, content) {
  return ts.createSourceFile(
    fullPath,
    content,
    ts.ScriptTarget.Latest,
    true,
    fullPath.endsWith(".tsx") || fullPath.endsWith(".jsx")
      ? ts.ScriptKind.TSX
      : ts.ScriptKind.TS,
  );
}

function extractPlaceholders(text) {
  const tokens = new Set();
  for (const match of text.matchAll(/\{([a-zA-Z0-9_]+)\}/gu)) {
    tokens.add(match[1]);
  }
  return [...tokens].sort();
}

function getPropertyKeyName(propName) {
  if (ts.isComputedPropertyName(propName))
    return getStaticStringValue(propName.expression);
  if (ts.isIdentifier(propName)) return propName.text;
  if (
    ts.isStringLiteral(propName) ||
    ts.isNoSubstitutionTemplateLiteral(propName)
  ) {
    return propName.text;
  }
  if (ts.isNumericLiteral(propName)) return propName.text;
  return null;
}

function getStaticStringValue(expr) {
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  if (ts.isParenthesizedExpression(expr)) {
    return getStaticStringValue(expr.expression);
  }
  if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
    return getStaticStringValue(expr.expression);
  }
  return null;
}

function extractStringMapObject(objExpr) {
  if (!ts.isObjectLiteralExpression(objExpr)) return null;
  const entries = new Map();
  let hasSpread = false;
  for (const prop of objExpr.properties) {
    if (ts.isSpreadAssignment(prop)) {
      hasSpread = true;
      continue;
    }
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = getPropertyKeyName(prop.name);
    if (key === null) continue;
    const value = getStaticStringValue(prop.initializer);
    entries.set(key, value);
  }
  return { entries, hasSpread };
}

function unwrapExpression(expr) {
  if (
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr) ||
    ts.isParenthesizedExpression(expr)
  ) {
    return unwrapExpression(expr.expression);
  }
  return expr;
}

function loadSupportedLocales(rootDir) {
  const localeFilePath = join(
    rootDir,
    "packages",
    "domain",
    "src",
    "locale.ts",
  );
  if (!existsSync(localeFilePath)) {
    return {
      hasRegistry: false,
      defaultLocale: "en",
      locales: [],
      byId: new Map(),
      nonDefaultLocales: [],
      completeLocales: [],
    };
  }
  const text = readFileSync(localeFilePath, "utf8");
  const sf = parseSource(localeFilePath, text);
  const locales = [];

  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (
        !ts.isIdentifier(decl.name) ||
        decl.name.text !== "SUPPORTED_LOCALES"
      ) {
        continue;
      }
      if (!decl.initializer) continue;
      const unwrapped = unwrapExpression(decl.initializer);
      if (!ts.isArrayLiteralExpression(unwrapped)) continue;
      for (const elem of unwrapped.elements) {
        const obj = unwrapExpression(elem);
        if (!ts.isObjectLiteralExpression(obj)) continue;
        let id = null;
        let completeness;
        for (const prop of obj.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const propName = getPropertyKeyName(prop.name);
          if (propName === "id") {
            id = getStaticStringValue(prop.initializer);
          } else if (propName === "completeness") {
            const val = getStaticStringValue(prop.initializer);
            if (val === "complete") {
              completeness = val;
            }
          }
        }
        if (id !== null) {
          locales.push({ id, completeness });
        }
      }
    }
  }

  const defaultLocale = locales[0]?.id ?? "en";
  const byId = new Map(locales.map((entry) => [entry.id, entry]));
  const nonDefaultLocales = locales.filter(
    (entry) => entry.id !== defaultLocale,
  );
  const completeLocales = nonDefaultLocales.filter(
    (entry) => entry.completeness === "complete",
  );

  return {
    hasRegistry: true,
    defaultLocale,
    locales,
    byId,
    nonDefaultLocales,
    completeLocales,
  };
}

function findDuplicateJsonKeys(rel, fullPath, text, errors) {
  const jsonSf = ts.parseJsonText(fullPath, text);
  const rootStmt = jsonSf.statements[0];
  if (!rootStmt || !ts.isExpressionStatement(rootStmt)) return;

  function walk(node, pathParts) {
    if (ts.isObjectLiteralExpression(node)) {
      const seen = new Set();
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = getPropertyKeyName(prop.name);
        if (key === null) continue;
        const nextPath = [...pathParts, key];
        if (seen.has(key)) {
          errors.push(`${rel}: duplicate JSON key "${nextPath.join(".")}"`);
        } else {
          seen.add(key);
        }
        walk(prop.initializer, nextPath);
      }
    } else if (ts.isArrayLiteralExpression(node)) {
      node.elements.forEach((elem, index) => {
        walk(elem, [...pathParts, String(index)]);
      });
    }
  }

  walk(rootStmt.expression, []);
}

function parseJsonObjectFile(rootDir, fullPath, errors) {
  const rel = toPosix(relative(rootDir, fullPath));
  const text = readFileSync(fullPath, "utf8");
  let json;
  try {
    json = JSON.parse(text);
  } catch (error) {
    errors.push(`${rel}: invalid JSON (${error.message})`);
    return null;
  }
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    errors.push(`${rel}: root must be a JSON object`);
    return null;
  }
  findDuplicateJsonKeys(rel, fullPath, text, errors);
  return { json, rel };
}

function jsonRecordToStringMap(rel, obj, errors, prefix = "") {
  const entries = new Map();
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value !== "string") {
      const fullKey = prefix ? `${prefix}.${key}` : key;
      errors.push(`${rel}: expected string value for "${fullKey}"`);
      continue;
    }
    entries.set(key, value);
  }
  return { entries, hasSpread: false };
}

function checkEnNonEmptyStrings(label, enMap, errors) {
  for (const [key, val] of enMap.entries) {
    if (typeof val === "string" && val.trim().length === 0) {
      errors.push(`${label}: "en" has empty string for key "${key}"`);
    }
  }
}

function compareCatalogMaps(
  label,
  baseMap,
  localeName,
  targetMap,
  errors,
  { allowMissing = false } = {},
) {
  for (const [key, baseVal] of baseMap.entries) {
    if (!targetMap.entries.has(key)) {
      if (!allowMissing) {
        errors.push(`${label}: locale "${localeName}" is missing key "${key}"`);
      }
      continue;
    }
    const targetVal = targetMap.entries.get(key);
    if (typeof targetVal === "string" && targetVal.trim().length === 0) {
      errors.push(
        `${label}: locale "${localeName}" has empty string for key "${key}"`,
      );
      continue;
    }
    if (typeof baseVal === "string" && typeof targetVal === "string") {
      const basePh = extractPlaceholders(baseVal);
      const targetPh = extractPlaceholders(targetVal);
      if (basePh.join(",") !== targetPh.join(",")) {
        errors.push(
          `${label}: placeholder mismatch for "${key}" in "${localeName}" (en: [${basePh.join(", ")}], ${localeName}: [${targetPh.join(", ")}])`,
        );
      }
    }
  }
  if (!baseMap.hasSpread) {
    for (const key of targetMap.entries.keys()) {
      if (!baseMap.entries.has(key)) {
        errors.push(
          `${label}: locale "${localeName}" has extra key "${key}" not present in "en"`,
        );
      }
    }
  }
}

function extractExportedStringObject(filePath) {
  if (!existsSync(filePath)) return null;
  const text = readFileSync(filePath, "utf8");
  const sf = parseSource(filePath, text);
  const declaredObjects = new Map();
  let defaultExportName = null;
  let found = null;
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const unwrapped = unwrapExpression(decl.initializer);
          if (ts.isObjectLiteralExpression(unwrapped)) {
            const parsed = extractStringMapObject(unwrapped);
            declaredObjects.set(decl.name.text, parsed);
            if (/^EN_.*_MESSAGES$/u.test(decl.name.text)) {
              found = parsed;
            }
          }
        }
      }
    } else if (ts.isExportAssignment(stmt)) {
      const unwrapped = unwrapExpression(stmt.expression);
      if (ts.isObjectLiteralExpression(unwrapped)) {
        found = extractStringMapObject(unwrapped);
      } else if (ts.isIdentifier(unwrapped)) {
        defaultExportName = unwrapped.text;
      }
    }
  }
  if (found === null && defaultExportName !== null) {
    found = declaredObjects.get(defaultExportName) ?? null;
  }
  return found;
}

function extractStringConstants(filePath) {
  const constants = new Map();
  if (!existsSync(filePath)) return constants;
  const sf = parseSource(filePath, readFileSync(filePath, "utf8"));
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name) && decl.initializer) {
        const val = getStaticStringValue(decl.initializer);
        if (val !== null) {
          constants.set(decl.name.text, val);
        }
      }
    }
  }
  return constants;
}

function discoverRouteNamespaces(rootDir) {
  const i18nDir = join(rootDir, "apps", "app", "src", "lib", "i18n");
  if (!existsSync(i18nDir)) return [];

  const preloadConstants = extractStringConstants(
    join(i18nDir, "preload-locale.ts"),
  );
  const discovered = [];
  const entries = readdirSync(i18nDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith("-messages.ts") &&
        !EXCLUDED_FILE_RE.test(entry.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const fullPath = join(i18nDir, entry.name);
    const text = readFileSync(fullPath, "utf8");
    const sf = parseSource(fullPath, text);
    const localConstants = extractStringConstants(fullPath);
    const declaredObjects = new Map();

    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const unwrapped = unwrapExpression(decl.initializer);
          if (ts.isObjectLiteralExpression(unwrapped)) {
            declaredObjects.set(
              decl.name.text,
              extractStringMapObject(unwrapped),
            );
          }
        }
      }
    }

    let nsName = null;
    let enMap = null;
    function visit(node) {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "createI18nNamespace"
      ) {
        const nsArg = node.arguments[0];
        if (nsArg) {
          const literal = getStaticStringValue(nsArg);
          if (literal !== null) {
            nsName = literal;
          } else if (ts.isIdentifier(nsArg)) {
            nsName =
              localConstants.get(nsArg.text) ??
              preloadConstants.get(nsArg.text) ??
              null;
          }
        }
        const msgArg = node.arguments[1];
        if (msgArg) {
          const unwrapped = unwrapExpression(msgArg);
          if (ts.isObjectLiteralExpression(unwrapped)) {
            enMap = extractStringMapObject(unwrapped);
          } else if (ts.isIdentifier(unwrapped)) {
            enMap = declaredObjects.get(unwrapped.text) ?? null;
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);

    if (enMap === null) {
      enMap = extractExportedStringObject(fullPath);
    }
    if (nsName === null) {
      nsName = entry.name.slice(0, -"-messages.ts".length);
    }
    if (enMap !== null) {
      discovered.push({ name: nsName, enFile: fullPath, enMap });
    }
  }

  return discovered;
}

function collectLocaleSubdirectories(localesDir, defaultLocale) {
  if (!existsSync(localesDir)) return [];
  return readdirSync(localesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== defaultLocale)
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

function registerSeenNamespace(seenNamespaces, nsName, owner, errors) {
  const prev = seenNamespaces.get(nsName);
  if (prev !== undefined) {
    errors.push(
      `Duplicate i18n namespace "${nsName}" in ${owner} (already declared in ${prev})`,
    );
    return false;
  }
  seenNamespaces.set(nsName, owner);
  return true;
}

function checkCoreAsyncNamespaces(
  rootDir,
  localeRegistry,
  seenNamespaces,
  errors,
) {
  const i18nDir = join(rootDir, "apps", "app", "src", "lib", "i18n");
  const routeNamespaces = discoverRouteNamespaces(rootDir);
  if (routeNamespaces.length === 0) return;

  const localesDir = join(i18nDir, "locales");
  const targetLocales = new Set([
    ...localeRegistry.nonDefaultLocales.map((entry) => entry.id),
    ...collectLocaleSubdirectories(localesDir, localeRegistry.defaultLocale),
  ]);
  const sortedLocales = [...targetLocales].sort((a, b) => a.localeCompare(b));

  for (const ns of routeNamespaces) {
    registerSeenNamespace(
      seenNamespaces,
      ns.name,
      toPosix(relative(rootDir, ns.enFile)),
      errors,
    );
    checkEnNonEmptyStrings(`core:${ns.name}`, ns.enMap, errors);
    for (const locale of sortedLocales) {
      const isComplete = localeRegistry.hasRegistry
        ? localeRegistry.byId.get(locale)?.completeness === "complete"
        : true;
      const tsPath = join(localesDir, locale, `${ns.name}.ts`);
      const jsonPath = join(localesDir, locale, `${ns.name}.json`);
      const hasTs = existsSync(tsPath);
      const hasJson = existsSync(jsonPath);

      if (!hasTs && !hasJson) {
        if (isComplete) {
          errors.push(
            `Core namespace "${ns.name}": missing locale file ${toPosix(relative(rootDir, tsPath))}`,
          );
        }
        continue;
      }

      if (hasTs) {
        const targetMap = extractExportedStringObject(tsPath);
        if (!targetMap) {
          errors.push(
            `Core namespace "${ns.name}": could not parse string catalog in ${toPosix(relative(rootDir, tsPath))}`,
          );
        } else {
          compareCatalogMaps(
            `core:${ns.name}`,
            ns.enMap,
            locale,
            targetMap,
            errors,
            { allowMissing: !isComplete },
          );
        }
      }

      if (hasJson) {
        const parsed = parseJsonObjectFile(rootDir, jsonPath, errors);
        if (parsed !== null) {
          const targetMap = jsonRecordToStringMap(
            parsed.rel,
            parsed.json,
            errors,
          );
          compareCatalogMaps(
            `core:${ns.name}`,
            ns.enMap,
            locale,
            targetMap,
            errors,
            { allowMissing: !isComplete },
          );
        }
      }
    }
  }
}

function readLocaleCatalogs(
  rel,
  sf,
  spread,
  localeMaps,
  localeRegistry,
  errors,
) {
  const specifier = `./${basename(rel).replace(/\.[jt]sx?$/u, "-locales.js")}`;
  const imported = sf.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      statement.moduleSpecifier.text === specifier &&
      statement.importClause?.namedBindings &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some(
        (binding) =>
          (binding.propertyName ?? binding.name).text === "localeCatalogs" &&
          binding.name.text === spread.expression.text,
      ),
  );
  const path = join(dirname(sf.fileName), specifier.replace(/\.js$/u, ".ts"));
  if (!imported || !existsSync(path)) {
    errors.push(rel + ": expected localeCatalogs from " + specifier);
    return;
  }
  const resource = parseSource(path, readFileSync(path, "utf8"));
  const declaration = resource.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((item) => item.name.text === "localeCatalogs");
  const catalogs =
    declaration?.initializer && unwrapExpression(declaration.initializer);
  if (!catalogs || !ts.isObjectLiteralExpression(catalogs)) {
    errors.push(rel + ": invalid localeCatalogs in " + specifier);
    return;
  }
  for (const prop of catalogs.properties) {
    const tag = prop.name && getPropertyKeyName(prop.name);
    const value =
      ts.isPropertyAssignment(prop) && unwrapExpression(prop.initializer);
    const map = value && extractStringMapObject(value);
    if (
      !tag ||
      tag === "en" ||
      !LOCALE_TAG_RE.test(tag) ||
      localeMaps.has(tag) ||
      !map ||
      map.hasSpread ||
      map.entries.size !== value.properties.length ||
      [...map.entries.values()].some((value) => value === null)
    ) {
      errors.push(
        `${rel}: invalid or duplicate locale catalog ${tag} in ${specifier}`,
      );
      continue;
    }
    localeMaps.set(tag, map);
  }
  for (const { id } of localeRegistry.completeLocales) {
    if (!localeMaps.has(id))
      errors.push(rel + ": missing locale " + id + " in " + specifier);
  }
}

function checkInlineLocaleObject(rel, node, localeRegistry, errors) {
  const names = node.properties.map(
    (prop) => prop.name && getPropertyKeyName(prop.name),
  );
  const hasEnglish = names.includes("en");
  if (!hasEnglish && rel.endsWith("-locales.ts")) return;
  const locale = names.find((name, index) => {
    if (!name || name === "en") return false;
    if (hasEnglish) return LOCALE_TAG_RE.test(name);
    const prop = node.properties[index];
    return (
      localeRegistry.byId.has(name) &&
      ts.isPropertyAssignment(prop) &&
      ts.isObjectLiteralExpression(unwrapExpression(prop.initializer))
    );
  });
  if (locale)
    errors.push(
      `${rel}: inline non-English locale "${locale}" must move to a locale resource`,
    );
}

function checkInlineCatalogCall(
  rel,
  sf,
  node,
  kind,
  seenNamespaces,
  enNamespaces,
  localeRegistry,
  errors,
) {
  const hasNamespaceArg =
    kind === "app" || (kind === "shared-ui" && node.arguments.length >= 2);
  const catalogArg = hasNamespaceArg ? node.arguments[1] : node.arguments[0];
  let nsVal = null;

  if (hasNamespaceArg) {
    const nsArg = node.arguments[0];
    nsVal = nsArg ? getStaticStringValue(nsArg) : null;
    if (nsVal !== null) {
      registerSeenNamespace(seenNamespaces, nsVal, rel, errors);
    }
  }

  const unwrappedCatalog = catalogArg ? unwrapExpression(catalogArg) : null;
  if (!unwrappedCatalog || !ts.isObjectLiteralExpression(unwrappedCatalog)) {
    return;
  }
  const localeMaps = new Map();
  for (const prop of unwrappedCatalog.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const localeName = getPropertyKeyName(prop.name);
    if (localeName === null) continue;
    const unwrappedVal = unwrapExpression(prop.initializer);
    if (ts.isObjectLiteralExpression(unwrappedVal)) {
      const parsed = extractStringMapObject(unwrappedVal);
      if (parsed) localeMaps.set(localeName, parsed);
    }
  }
  const enMap = localeMaps.get("en");
  if (!enMap) return;
  const spreads = unwrappedCatalog.properties.filter(ts.isSpreadAssignment);
  for (const spread of spreads)
    readLocaleCatalogs(rel, sf, spread, localeMaps, localeRegistry, errors);
  if (
    !spreads.length &&
    existsSync(sf.fileName.replace(/\.[jt]sx?$/u, "-locales.ts"))
  ) {
    errors.push(rel + ": missing localeCatalogs spread");
  }
  if (nsVal !== null && enNamespaces !== null) {
    enNamespaces.set(nsVal, enMap);
  }
  for (const [localeName, targetMap] of localeMaps) {
    if (localeName === "en") {
      checkEnNonEmptyStrings(rel, targetMap, errors);
      continue;
    }
    const allowMissing = localeRegistry.hasRegistry
      ? localeRegistry.byId.get(localeName)?.completeness !== "complete"
      : false;
    compareCatalogMaps(rel, enMap, localeName, targetMap, errors, {
      allowMissing,
    });
  }
}

function collectExternalCoreNamespaces(rootDir, errors) {
  const namespaces = new Map();
  for (const [ns, source] of EXTERNAL_CORE_EN_NAMESPACE_SOURCES) {
    const fullPath = join(rootDir, source.path);
    if (!existsSync(fullPath)) {
      continue;
    }
    const sf = parseSource(fullPath, readFileSync(fullPath, "utf8"));
    let catalog = null;
    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.name.text !== source.exportName)
          continue;
        if (!decl.initializer) continue;
        const initializer = unwrapExpression(decl.initializer);
        if (!ts.isObjectLiteralExpression(initializer)) continue;
        catalog = extractStringMapObject(initializer);
      }
    }
    if (catalog === null) {
      errors.push(
        `External Core namespace "${ns}": ${source.path} does not define ${source.exportName} as a string map`,
      );
      continue;
    }
    namespaces.set(ns, catalog);
  }
  return namespaces;
}

function collectSharedUiNamespaces(
  rootDir,
  localeRegistry,
  seenNamespaces,
  errors,
) {
  const sharedUiDir = join(rootDir, "packages", "shared-ui", "src");
  const sharedUiEnNamespaces = new Map();
  if (!existsSync(sharedUiDir)) return sharedUiEnNamespaces;

  const files = collectFiles(rootDir, sharedUiDir, (rel) =>
    /\.(tsx?|jsx?)$/u.test(rel),
  );
  for (const { rel, fullPath } of files) {
    const sf = parseSource(fullPath, readFileSync(fullPath, "utf8"));
    function visit(node) {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "createSharedTranslator"
      ) {
        checkInlineCatalogCall(
          rel,
          sf,
          node,
          "shared-ui",
          seenNamespaces,
          sharedUiEnNamespaces,
          localeRegistry,
          errors,
        );
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  return sharedUiEnNamespaces;
}

function checkCoreLocaleBundles(
  rootDir,
  localeRegistry,
  appEnNamespaces,
  sharedUiEnNamespaces,
  errors,
) {
  const localesDir = join(
    rootDir,
    "apps",
    "app",
    "src",
    "lib",
    "i18n",
    "locales",
  );
  const targetLocales = new Set([
    ...localeRegistry.nonDefaultLocales.map((entry) => entry.id),
    ...collectLocaleSubdirectories(localesDir, localeRegistry.defaultLocale),
  ]);
  if (targetLocales.size === 0) return;

  const sortedLocales = [...targetLocales].sort((a, b) => a.localeCompare(b));
  const hasAnyCoreBundle = sortedLocales.some((locale) =>
    existsSync(join(localesDir, locale, "core.json")),
  );
  const requiresCoreBundle = appEnNamespaces.size > 0 || hasAnyCoreBundle;
  const parsedCompleteBundles = new Map();

  for (const locale of sortedLocales) {
    const isComplete = localeRegistry.hasRegistry
      ? localeRegistry.byId.get(locale)?.completeness === "complete"
      : false;
    const coreJsonPath = join(localesDir, locale, "core.json");
    if (!existsSync(coreJsonPath)) {
      if (isComplete && requiresCoreBundle) {
        errors.push(
          `Core bundle: missing ${toPosix(relative(rootDir, coreJsonPath))}`,
        );
      }
      continue;
    }

    const parsed = parseJsonObjectFile(rootDir, coreJsonPath, errors);
    if (parsed === null) continue;
    const { json, rel } = parsed;

    if (isComplete) {
      parsedCompleteBundles.set(locale, { json, rel });
    }

    for (const [ns, nsValue] of Object.entries(json)) {
      const appEnMap = appEnNamespaces.get(ns);
      const sharedEnMap = sharedUiEnNamespaces.get(ns);
      const isKnownExtra = KNOWN_EXTRA_CORE_NAMESPACES.has(ns);

      if (
        appEnMap === undefined &&
        sharedEnMap === undefined &&
        !isKnownExtra
      ) {
        errors.push(`${rel}: unknown namespace "${ns}"`);
        continue;
      }

      if (
        nsValue === null ||
        typeof nsValue !== "object" ||
        Array.isArray(nsValue)
      ) {
        errors.push(`${rel}: namespace "${ns}" must be a JSON object`);
        continue;
      }

      const targetMap = jsonRecordToStringMap(rel, nsValue, errors, ns);
      if (appEnMap !== undefined) {
        compareCatalogMaps(
          `${rel} [${ns}]`,
          appEnMap,
          locale,
          targetMap,
          errors,
          { allowMissing: !isComplete },
        );
      } else if (sharedEnMap !== undefined) {
        compareCatalogMaps(
          `${rel} [${ns}]`,
          sharedEnMap,
          locale,
          targetMap,
          errors,
          { allowMissing: true },
        );
      } else {
        for (const [key, val] of targetMap.entries) {
          if (val.trim().length === 0) {
            errors.push(
              `${rel} [${ns}]: locale "${locale}" has empty string for key "${key}"`,
            );
          }
        }
      }
    }

    if (isComplete) {
      for (const ns of appEnNamespaces.keys()) {
        if (!Object.hasOwn(json, ns)) {
          errors.push(
            `${rel}: complete locale "${locale}" is missing namespace "${ns}"`,
          );
        }
      }
    }
  }

  if (parsedCompleteBundles.size >= 2) {
    const completeEntries = [...parsedCompleteBundles.entries()];
    for (const extraNs of KNOWN_EXTRA_CORE_NAMESPACES) {
      const keyOwners = new Map();
      for (const [locale, { json }] of completeEntries) {
        const nsObj = json[extraNs];
        if (nsObj && typeof nsObj === "object" && !Array.isArray(nsObj)) {
          for (const key of Object.keys(nsObj)) {
            if (!keyOwners.has(key)) {
              keyOwners.set(key, locale);
            }
          }
        }
      }
      if (keyOwners.size === 0) continue;
      for (const [locale, { json, rel }] of completeEntries) {
        const nsObj = json[extraNs];
        const presentKeys =
          nsObj && typeof nsObj === "object" && !Array.isArray(nsObj)
            ? nsObj
            : null;
        for (const [key, refLocale] of keyOwners) {
          if (presentKeys === null || !Object.hasOwn(presentKeys, key)) {
            errors.push(
              `${rel} [${extraNs}]: locale "${locale}" is missing key "${key}" present in "${refLocale}"`,
            );
          }
        }
      }
    }
  }
}

function checkPluginL3Locales(rootDir, localeRegistry, errors) {
  const pluginsDir = join(rootDir, "plugins");
  if (!existsSync(pluginsDir)) return;
  const pluginDirs = readdirSync(pluginsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const pluginEntry of pluginDirs) {
    const localesDir = join(pluginsDir, pluginEntry.name, "src", "locales");
    if (!existsSync(localesDir)) continue;
    const jsonFiles = readdirSync(localesDir)
      .filter((name) => name.endsWith(".json"))
      .sort();
    if (jsonFiles.length === 0) continue;

    const i18nFile = join(pluginsDir, pluginEntry.name, "src", "i18n.ts");
    const enMap = extractExportedStringObject(i18nFile);
    if (!enMap) {
      errors.push(
        `plugin-l3:${pluginEntry.name}: missing EN_*_MESSAGES dictionary in ${toPosix(relative(rootDir, i18nFile))}`,
      );
      continue;
    }
    checkEnNonEmptyStrings(`plugin-l3:${pluginEntry.name}`, enMap, errors);

    const seenTags = new Set();
    for (const fileName of jsonFiles) {
      const fullPath = join(localesDir, fileName);
      const rel = toPosix(relative(rootDir, fullPath));
      const tag = fileName.slice(0, -".json".length);
      if (!LOCALE_TAG_RE.test(tag)) {
        errors.push(`${rel}: invalid BCP-47 locale filename "${fileName}"`);
        continue;
      }
      seenTags.add(tag);
      const parsed = parseJsonObjectFile(rootDir, fullPath, errors);
      if (parsed === null) continue;
      const targetMap = jsonRecordToStringMap(parsed.rel, parsed.json, errors);
      const isComplete = localeRegistry.hasRegistry
        ? localeRegistry.byId.get(tag)?.completeness === "complete"
        : true;
      compareCatalogMaps(
        `plugin-l3:${pluginEntry.name}`,
        enMap,
        tag,
        targetMap,
        errors,
        { allowMissing: !isComplete },
      );
    }

    if (localeRegistry.hasRegistry) {
      for (const completeLocale of localeRegistry.completeLocales) {
        if (!seenTags.has(completeLocale.id)) {
          errors.push(
            `plugin-l3:${pluginEntry.name}: missing locale file plugins/${pluginEntry.name}/src/locales/${completeLocale.id}.json`,
          );
        }
      }
    }
  }
}

function resolveConst(expr, sf, fullPath, followImports = true) {
  const value = unwrapExpression(expr);
  if (!ts.isIdentifier(value)) return value;
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.name.text === value.text &&
          decl.initializer
        )
          return unwrapExpression(decl.initializer);
      }
    }
    const bindings =
      ts.isImportDeclaration(stmt) && stmt.importClause?.namedBindings;
    if (!followImports || !bindings || !ts.isNamedImports(bindings)) continue;
    const imported = bindings.elements.find(
      (element) => element.name.text === value.text,
    );
    const specifier = stmt.moduleSpecifier.text;
    if (!imported || !specifier.startsWith(".")) continue;
    const base = join(dirname(fullPath), specifier.replace(/\.js$/u, ""));
    const target = [`${base}.ts`, `${base}.tsx`].find((path) =>
      existsSync(path),
    );
    if (!target) return null;
    const targetSf = parseSource(target, readFileSync(target, "utf8"));
    return resolveConst(
      imported.propertyName ?? imported.name,
      targetSf,
      target,
      false,
    );
  }
  return null;
}

function readPluginLocaleKeys(rootDir, plugin, localeRegistry) {
  const keys = new Set();
  for (const { id } of localeRegistry.completeLocales) {
    const path = join(rootDir, "plugins", plugin, "locales", `${id}.json`);
    if (!existsSync(path)) continue;
    let json;
    try {
      json = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      continue;
    }
    for (const section of PLUGIN_REGISTRATION_SECTIONS.values())
      for (const key of Object.keys(json?.[section] ?? {}))
        keys.add(`${section}.${key}`);
  }
  return keys;
}

function registrationSection(node, sf) {
  if (!ts.isCallExpression(node)) return undefined;
  const callee = node.expression.getText(sf).replace(/\s+/gu, "");
  return PLUGIN_REGISTRATION_SECTIONS.get(
    callee.split(".").slice(-2).join("."),
  );
}

function scanPluginRegistrations(rel, fullPath, sf, localeKeys) {
  const hits = [];
  function report(node, section, key) {
    if (localeKeys.has(`${section}.${key}`)) return;
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    hits.push({
      file: rel,
      line: pos.line + 1,
      column: pos.character + 1,
      kind: "plugin-locale",
      text: `${section}.${key}`,
    });
  }
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.arguments[0]
    ) {
      const section = registrationSection(node, sf);
      const arg = section && resolveConst(node.arguments[0], sf, fullPath);
      if (arg && ts.isObjectLiteralExpression(arg)) {
        for (const prop of arg.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          if (section === "settings") {
            const name = ts.isComputedPropertyName(prop.name)
              ? resolveConst(prop.name.expression, sf, fullPath)
              : null;
            const key = name
              ? getStaticStringValue(name)
              : getPropertyKeyName(prop.name);
            if (key) report(node, section, key);
          } else if (getPropertyKeyName(prop.name) === "id") {
            const id = resolveConst(prop.initializer, sf, fullPath);
            const key = id && getStaticStringValue(id);
            if (key) report(node, section, key);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return hits;
}

function checkPluginSidecarLocales(rootDir, localeRegistry, errors) {
  const pluginsDir = join(rootDir, "plugins");
  if (!existsSync(pluginsDir)) return;
  const pluginDirs = readdirSync(pluginsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const pluginEntry of pluginDirs) {
    const localesDir = join(pluginsDir, pluginEntry.name, "locales");
    if (!existsSync(localesDir)) continue;
    const files = readdirSync(localesDir)
      .filter((name) => name.endsWith(".json"))
      .sort();
    const parsedByLocale = new Map();

    for (const fileName of files) {
      const fullPath = join(localesDir, fileName);
      const rel = toPosix(relative(rootDir, fullPath));
      const tag = fileName.slice(0, -".json".length);
      if (!LOCALE_TAG_RE.test(tag)) {
        errors.push(`${rel}: invalid BCP-47 locale filename "${fileName}"`);
        continue;
      }
      const stat = statSync(fullPath);
      if (stat.size > MAX_PLUGIN_LOCALE_BYTES) {
        errors.push(
          `${rel}: exceeds ${MAX_PLUGIN_LOCALE_BYTES} byte limit (${stat.size} bytes)`,
        );
        continue;
      }
      const parsed = parseJsonObjectFile(rootDir, fullPath, errors);
      if (parsed === null) continue;
      const { json } = parsed;
      for (const section of Object.keys(json)) {
        if (!ALLOWED_PLUGIN_LOCALE_SECTIONS.has(section)) {
          errors.push(`${rel}: unknown top-level section "${section}"`);
        }
      }
      const checkNonEmptyStrings = (value, pathParts) => {
        if (typeof value === "string") {
          if (value.trim().length === 0) {
            errors.push(`${rel}: empty string at ${pathParts.join(".")}`);
          }
          return;
        }
        if (value && typeof value === "object" && !Array.isArray(value)) {
          for (const [k, v] of Object.entries(value)) {
            checkNonEmptyStrings(v, [...pathParts, k]);
          }
        }
      };
      checkNonEmptyStrings(json, []);
      parsedByLocale.set(tag, json);
    }

    const parityTags = localeRegistry.hasRegistry
      ? localeRegistry.completeLocales.map((entry) => entry.id)
      : [...parsedByLocale.keys()].filter(
          (tag) => tag !== localeRegistry.defaultLocale,
        );
    const presentParityTags = parityTags.filter((tag) =>
      parsedByLocale.has(tag),
    );
    const relPlugin = `plugins/${pluginEntry.name}/locales`;

    if (localeRegistry.hasRegistry && presentParityTags.length > 0) {
      for (const tag of parityTags) {
        if (!parsedByLocale.has(tag)) {
          errors.push(
            `${relPlugin}/${tag}.json: missing complete locale sidecar file`,
          );
        }
      }
    }

    if (presentParityTags.length >= 2) {
      const collectKeys = (obj, prefix = "") => {
        const keys = new Set();
        if (!obj || typeof obj !== "object") return keys;
        for (const [k, v] of Object.entries(obj)) {
          const next = prefix ? `${prefix}.${k}` : k;
          if (typeof v === "string") {
            keys.add(next);
          } else if (v && typeof v === "object" && !Array.isArray(v)) {
            for (const nested of collectKeys(v, next)) keys.add(nested);
          }
        }
        return keys;
      };
      const keysByTag = new Map(
        presentParityTags.map((tag) => [
          tag,
          collectKeys(parsedByLocale.get(tag)),
        ]),
      );
      const keyOwners = new Map();
      for (const tag of presentParityTags) {
        for (const key of keysByTag.get(tag)) {
          if (!keyOwners.has(key)) {
            keyOwners.set(key, tag);
          }
        }
      }
      for (const tag of presentParityTags) {
        const tagKeys = keysByTag.get(tag);
        for (const [key, ownerTag] of keyOwners) {
          if (!tagKeys.has(key)) {
            errors.push(
              `${relPlugin}/${tag}.json: missing key "${key}" present in ${ownerTag}.json`,
            );
          }
        }
      }
    }
  }
}

function isLocaleIdentifier(expr) {
  if (ts.isPropertyAccessExpression(expr)) return isLocaleIdentifier(expr.name);
  return (
    ts.isIdentifier(expr) &&
    /^(?:locale|resolvedLocale|activeLocale|currentLocale|uiLocale|lang|language)$/u.test(
      expr.text,
    )
  );
}

function localeBranch(node) {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "startsWith" &&
    isLocaleIdentifier(node.expression.expression)
  ) {
    const tag = node.arguments[0] && getStaticStringValue(node.arguments[0]);
    if (tag && LOCALE_TAG_RE.test(tag.replace(/-$/u, "")))
      return `${node.expression.getText()}(${tag})`;
  }
  if (
    ts.isCaseClause(node) &&
    isLocaleIdentifier(node.parent.parent.expression)
  ) {
    const tag = getStaticStringValue(node.expression);
    if (tag && LOCALE_TAG_RE.test(tag)) return `case ${tag}`;
  }
  if (!ts.isBinaryExpression(node)) return null;
  const op = ts.tokenToString(node.operatorToken.kind);
  if (!["===", "!==", "==", "!="].includes(op)) return null;
  for (const [subject, value] of [
    [node.left, node.right],
    [node.right, node.left],
  ]) {
    const tag = getStaticStringValue(value);
    if (tag && LOCALE_TAG_RE.test(tag) && isLocaleIdentifier(subject))
      return `${subject.getText()} ${op} ${tag}`;
  }
  return null;
}

export function isUserVisibleTextLiteral(raw) {
  const trimmed = raw.replace(/\s+/gu, " ").trim();
  if (
    /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(
      trimmed,
    )
  )
    return true;
  if (trimmed.length < 2) return false;
  if (TECHNICAL_TOKEN_RE.test(trimmed)) return false;
  if (/^[a-z]{2,}$/u.test(trimmed)) return true;
  if (/^(?:[a-z0-9_-]+:)?[a-z0-9_/-]+(?:\.[a-z0-9_-]+)*$/u.test(trimmed))
    return false;
  if (/^--[a-z0-9-]+$/u.test(trimmed)) return false;
  if (trimmed.includes("{{") || trimmed.includes("}}")) return false;
  if (/^[a-z]+(?:[A-Z][a-z0-9]+)+$/u.test(trimmed)) return false;
  if (/^[A-Z][A-Z0-9_]+$/u.test(trimmed)) return false;
  return /\p{L}{2,}/u.test(trimmed);
}

const DATE_OPTION_RE =
  /^(dateStyle|timeStyle|weekday|year|month|day|hour|minute|second)$/u;

function dateLocaleIssue(node) {
  const callee = node.expression;
  if (!ts.isPropertyAccessExpression(callee)) return null;
  const method = callee.name.text;
  const [locale, options] = node.arguments ?? [];
  if (method === "DateTimeFormat" && callee.expression.getText() === "Intl") {
    const access = node.parent;
    if (
      ts.isPropertyAccessExpression(access) &&
      (access.name.text === "resolvedOptions" ||
        (access.name.text === "format" &&
          ts.isExpressionStatement(access.parent.parent)))
    )
      return null;
  } else if (method === "toLocaleString") {
    if (!options || !ts.isObjectLiteralExpression(options)) return null;
    const hasDateOption = options.properties.some(
      (prop) => prop.name && DATE_OPTION_RE.test(getPropertyKeyName(prop.name)),
    );
    if (!hasDateOption) return null;
  } else if (method !== "toLocaleDateString" && method !== "toLocaleTimeString")
    return null;

  if (!locale || (ts.isIdentifier(locale) && locale.text === "undefined"))
    return method + ": default";
  const fixed = getStaticStringValue(locale);
  return fixed === null ? null : method + ": " + fixed;
}

function getJsxTagName(tagNameNode) {
  if (ts.isIdentifier(tagNameNode)) return tagNameNode.text;
  if (ts.isPropertyAccessExpression(tagNameNode)) return tagNameNode.name.text;
  return "";
}

function isUiSource(rel) {
  return (
    !rel.startsWith("plugins/") ||
    /\.[jt]sx$/u.test(rel) ||
    /\/(?:app|components|hooks|ui|views)\//u.test(rel)
  );
}

function isDictionaryNode(node) {
  if (ts.isCallExpression(node))
    return /(?:createAppI18n|createPluginI18n|createSharedTranslator|createI18nNamespace)$/u.test(
      node.expression.getText(),
    );
  return (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    /^EN_/u.test(node.name.text)
  );
}

function isShownObjectField(prop, key, sf) {
  if (!["label", "title", "body", "description"].includes(key)) return false;
  if (registrationSection(prop.parent.parent, sf) === "commands") return false;
  const siblings = new Set(
    prop.parent.properties.map((sibling) =>
      sibling.name ? getPropertyKeyName(sibling.name) : null,
    ),
  );
  return (
    (siblings.has("title") && siblings.has("body")) ||
    ["onSelect", "onClick", "onAction", "onPress", "run"].some((name) =>
      siblings.has(name),
    )
  );
}

function isSilencedErrorMessage(prop, key) {
  return (
    key === "errorMessage" &&
    prop.parent.properties.some(
      (sibling) =>
        ts.isPropertyAssignment(sibling) &&
        getPropertyKeyName(sibling.name) === "showErrorToast" &&
        sibling.initializer.kind === ts.SyntaxKind.FalseKeyword,
    )
  );
}

function enclosingFunctionName(node) {
  let fn = node.parent;
  while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
  if (!fn) return null;
  if (fn.name) return getPropertyKeyName(fn.name);
  return ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)
    ? fn.parent.name.text
    : null;
}

function scanUserVisibleLiteralsInFile(rel, sf) {
  const occurrences = [];
  const checkNamedCopy =
    isUiSource(rel) && !/(?:-locales\.ts$|\/locales\/)/u.test(rel);
  const checkLocaleUsage = !LOCALE_INFRASTRUCTURE.has(rel);

  function record(node, kind, value) {
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    occurrences.push({
      file: rel,
      line: pos.line + 1,
      column: pos.character + 1,
      kind,
      text: value.replace(/\s+/gu, " ").trim(),
    });
  }

  function scanValue(expr, kind) {
    if (!expr) return;
    if (
      ts.isParenthesizedExpression(expr) ||
      ts.isAsExpression(expr) ||
      ts.isSatisfiesExpression(expr)
    ) {
      scanValue(expr.expression, kind);
    } else if (ts.isConditionalExpression(expr)) {
      scanValue(expr.whenTrue, kind);
      scanValue(expr.whenFalse, kind);
    } else if (ts.isBinaryExpression(expr)) {
      const op = expr.operatorToken.kind;
      if (
        [
          ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.QuestionQuestionToken,
          ts.SyntaxKind.PlusToken,
        ].includes(op)
      ) {
        scanValue(expr.left, kind);
        scanValue(expr.right, kind);
      } else if (op === ts.SyntaxKind.AmpersandAmpersandToken)
        scanValue(expr.right, kind);
    } else if (ts.isTemplateExpression(expr)) {
      const parts = [
        expr.head.text,
        ...expr.templateSpans.map((span) => span.literal.text),
      ];
      if (parts.some(isUserVisibleTextLiteral))
        record(expr, kind, parts.join("{}"));
      for (const span of expr.templateSpans) scanValue(span.expression, kind);
    } else {
      const text = getStaticStringValue(expr);
      if (text !== null && isUserVisibleTextLiteral(text))
        record(expr, kind, text);
    }
  }

  function scanNamedCopy(node) {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (isDictionaryNode(parent)) return;
    }
    if (ts.isPropertyAssignment(node)) {
      const key = getPropertyKeyName(node.name);
      if (
        key &&
        !isSilencedErrorMessage(node, key) &&
        (COPY_NAME_RE.test(key) || isShownObjectField(node, key, sf))
      )
        scanValue(node.initializer, `prop:${key}`);
    } else if (ts.isVariableDeclaration(node)) {
      if (
        ts.isIdentifier(node.name) &&
        (COPY_NAME_RE.test(node.name.text) || node.name.text === "title") &&
        !node.name.text.endsWith("Label")
      )
        scanValue(node.initializer, `var:${node.name.text}`);
    } else if (ts.isReturnStatement(node)) {
      const name = enclosingFunctionName(node);
      if (name && COPY_FUNCTION_RE.test(name))
        scanValue(node.expression, `return:${name}`);
    } else if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) {
      const name = enclosingFunctionName(node.body);
      if (name && COPY_FUNCTION_RE.test(name))
        scanValue(node.body, `return:${name}`);
    } else if (ts.isBindingElement(node) || ts.isParameter(node)) {
      if (
        ts.isIdentifier(node.name) &&
        (COPY_NAME_RE.test(node.name.text) || node.name.text === "label")
      )
        scanValue(node.initializer, `default:${node.name.text}`);
    } else if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name
        : node.expression;
      if (ts.isIdentifier(callee) && ERROR_SETTER_RE.test(callee.text))
        scanValue(node.arguments[0], `call:${callee.text}`);
    }
  }

  function visit(node, inNonUiTag) {
    if (checkNamedCopy) scanNamedCopy(node);
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      (node.name.text === "label" || node.name.text.endsWith("Label"))
    )
      scanValue(node.initializer, "label");

    if (checkLocaleUsage) {
      if (
        ts.isReturnStatement(node) &&
        node.expression &&
        ts.isStringLiteralLike(node.expression) &&
        /^(Today|Yesterday|Tomorrow)$/u.test(node.expression.text)
      )
        record(node.expression, "relative-day", node.expression.text);

      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const issue = dateLocaleIssue(node);
        if (issue) record(node, "date-locale", issue);
      }
      const branch = localeBranch(node);
      if (branch) record(node, "hardcoded locale branch", branch);
    }
    if (
      ts.isJsxExpression(node) &&
      !inNonUiTag &&
      !ts.isJsxAttribute(node.parent)
    ) {
      scanValue(node.expression, "jsx-text");
    }

    if (ts.isJsxElement(node)) {
      const tagName = getJsxTagName(node.openingElement.tagName);
      const nextNonUi = inNonUiTag || NON_UI_JSX_ELEMENTS.has(tagName);
      visit(node.openingElement, inNonUiTag);
      for (const child of node.children) {
        visit(child, nextNonUi);
      }
      return;
    }

    if (ts.isJsxSelfClosingElement(node)) {
      const tagName = getJsxTagName(node.tagName);
      const nextNonUi = inNonUiTag || NON_UI_JSX_ELEMENTS.has(tagName);
      visit(node.attributes, inNonUiTag);
      return;
    }

    if (ts.isJsxText(node) && !inNonUiTag) {
      const text = node.getText(sf);
      if (isUserVisibleTextLiteral(text)) {
        record(node, "jsx-text", text);
      }
      return;
    }

    if (ts.isJsxAttribute(node) && !inNonUiTag) {
      const attrName = ts.isIdentifier(node.name)
        ? node.name.text
        : node.name.getText(sf);
      if (
        node.initializer &&
        (VISIBLE_JSX_ATTRS.has(attrName) ||
          COPY_JSX_ATTRS.has(attrName) ||
          COPY_NAME_RE.test(attrName))
      ) {
        scanValue(
          ts.isJsxExpression(node.initializer)
            ? node.initializer.expression
            : node.initializer,
          `jsx-attr:${attrName}`,
        );
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const dialogName = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee) &&
            ts.isIdentifier(callee.expression) &&
            callee.expression.text === "window"
          ? callee.name.text
          : null;
      if (dialogName && ["alert", "confirm", "prompt"].includes(dialogName)) {
        scanValue(node.arguments[0], "dialog");
      }
      let isToast = false;
      if (
        ts.isIdentifier(node.expression) &&
        TOAST_OBJECT_NAMES.has(node.expression.text)
      ) {
        isToast = true;
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        TOAST_OBJECT_NAMES.has(node.expression.expression.text) &&
        TOAST_METHODS.has(node.expression.name.text)
      ) {
        isToast = true;
      }
      if (isToast) {
        scanValue(node.arguments[0], "toast");
        const secondArg = node.arguments[1];
        if (secondArg && ts.isObjectLiteralExpression(secondArg)) {
          for (const prop of secondArg.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const propKey = getPropertyKeyName(prop.name);
            if (propKey === "description") {
              scanValue(prop.initializer, "toast-description");
            }
          }
        }
      }
    }

    ts.forEachChild(node, (child) => visit(child, inNonUiTag));
  }

  visit(sf, false);
  return occurrences;
}

export function scanRepository(rootDir) {
  const errors = [];
  const literalCounts = {};
  const literalOccurrences = [];
  const seenNamespaces = new Map();
  const pluginLocaleKeys = new Map();
  for (const extraNs of KNOWN_EXTRA_CORE_NAMESPACES) {
    seenNamespaces.set(extraNs, "built-in extra Core namespace");
  }
  const localeRegistry = loadSupportedLocales(rootDir);
  const appEnNamespaces = collectExternalCoreNamespaces(rootDir, errors);

  checkCoreAsyncNamespaces(rootDir, localeRegistry, seenNamespaces, errors);
  checkPluginSidecarLocales(rootDir, localeRegistry, errors);
  checkPluginL3Locales(rootDir, localeRegistry, errors);

  const sharedUiEnNamespaces = collectSharedUiNamespaces(
    rootDir,
    localeRegistry,
    seenNamespaces,
    errors,
  );

  const codeFiles = [
    "apps/app/src",
    "packages/shared-ui/src",
    "packages/thread-view/src",
    "plugins",
  ].flatMap((dir) =>
    collectFiles(rootDir, join(rootDir, dir), (rel) => /\.[jt]sx?$/u.test(rel)),
  );

  for (const { rel, fullPath } of codeFiles) {
    const content = readFileSync(fullPath, "utf8");
    const sf = parseSource(fullPath, content);

    function visitCatalogs(node) {
      if (ts.isObjectLiteralExpression(node))
        checkInlineLocaleObject(rel, node, localeRegistry, errors);
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        if (
          node.expression.text === "createAppI18n" ||
          (node.expression.text === "createSharedTranslator" &&
            rel.startsWith("apps/app/src/"))
        ) {
          checkInlineCatalogCall(
            rel,
            sf,
            node,
            node.expression.text === "createAppI18n" ? "app" : "shared-ui",
            seenNamespaces,
            appEnNamespaces,
            localeRegistry,
            errors,
          );
        } else if (node.expression.text === "experimental_createPluginI18n") {
          checkInlineCatalogCall(
            rel,
            sf,
            node,
            "plugin",
            seenNamespaces,
            null,
            localeRegistry,
            errors,
          );
        }
      }
      ts.forEachChild(node, visitCatalogs);
    }
    visitCatalogs(sf);

    const hits = scanUserVisibleLiteralsInFile(rel, sf);
    if (rel.startsWith("plugins/") && localeRegistry.completeLocales.length) {
      const plugin = rel.split("/")[1];
      if (!pluginLocaleKeys.has(plugin))
        pluginLocaleKeys.set(
          plugin,
          readPluginLocaleKeys(rootDir, plugin, localeRegistry),
        );
      hits.push(
        ...scanPluginRegistrations(
          rel,
          fullPath,
          sf,
          pluginLocaleKeys.get(plugin),
        ),
      );
    }
    if (hits.length > 0) {
      literalCounts[rel] = hits.length;
      literalOccurrences.push(...hits);
    }
  }

  checkCoreLocaleBundles(
    rootDir,
    localeRegistry,
    appEnNamespaces,
    sharedUiEnNamespaces,
    errors,
  );

  const sortedCounts = Object.fromEntries(
    Object.entries(literalCounts).sort(([a], [b]) => a.localeCompare(b)),
  );
  const totalLiterals = Object.values(sortedCounts).reduce(
    (sum, n) => sum + n,
    0,
  );

  return {
    errors,
    scannedFiles: codeFiles.length,
    literalCounts: sortedCounts,
    literalOccurrences,
    totalLiterals,
  };
}

export function runI18nCheck({
  rootDir,
  write = false,
  init = false,
  list = false,
} = {}) {
  const targetRoot = rootDir ?? process.env.BB_I18N_CHECK_ROOT ?? REPO_ROOT;
  const baselinePath = join(targetRoot, "scripts", "i18n-baseline.json");
  const result = scanRepository(targetRoot);
  const failures = [...result.errors];

  if (list) {
    for (const hit of result.literalOccurrences) {
      process.stdout.write(
        `${hit.file}:${hit.line}:${hit.column} [${hit.kind}] ${JSON.stringify(hit.text)}\n`,
      );
    }
  }

  const exists = existsSync(baselinePath);
  if (!exists && !(write && init)) {
    failures.push("Missing i18n baseline file");
    return { ok: false, failures, result };
  }
  const baseline = exists
    ? JSON.parse(readFileSync(baselinePath, "utf8"))
    : { version: 2, files: {} };
  if (baseline.version !== 2) {
    failures.push("Expected version 2 of scripts/i18n-baseline.json");
    return { ok: false, failures, result };
  }

  const remaining = new Map();
  for (const [file, entries] of Object.entries(baseline.files)) {
    const counts = new Map();
    for (const entry of entries)
      counts.set(entry, (counts.get(entry) ?? 0) + 1);
    remaining.set(file, counts);
  }
  const files = {};
  for (const hit of result.literalOccurrences) {
    const key = `[${hit.kind}] ${hit.text}`;
    (files[hit.file] ??= []).push(key);
    const counts = remaining.get(hit.file);
    const allowed = counts?.get(key) ?? 0;
    if (allowed) counts.set(key, allowed - 1);
    else if (exists)
      failures.push(`${hit.file}:${hit.line}:${hit.column}: New ${key}`);
  }
  if (!write) {
    for (const [file, counts] of remaining) {
      if ([...counts.values()].some((n) => n > 0))
        failures.push(
          `${file}: baseline decreased, run node scripts/check-i18n.mjs --write`,
        );
    }
  } else if (!failures.length) {
    for (const entries of Object.values(files)) entries.sort();
    const payload = { version: 2, total: result.totalLiterals, files };
    writeFileSync(
      baselinePath,
      `${JSON.stringify(payload, null, 2)}\n`,
      "utf8",
    );
  }

  return {
    ok: failures.length === 0,
    failures,
    result,
  };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const write = args.has("--write");
  const init = args.has("--init");
  const list = args.has("--list");
  const outcome = runI18nCheck({ write, init, list });
  if (!outcome.ok) {
    process.stderr.write(
      `i18n check failed (${outcome.failures.length} issue(s)):\n`,
    );
    for (const failure of outcome.failures) {
      process.stderr.write(`- ${failure}\n`);
    }
    process.exit(1);
  }
  process.stdout.write(
    `i18n check passed (dictionaries valid, ${outcome.result.scannedFiles} source files scanned, ${outcome.result.totalLiterals} tracked baseline occurrences across ${Object.keys(outcome.result.literalCounts).length} files).\n`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  main();
}
