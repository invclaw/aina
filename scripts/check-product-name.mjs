#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const PRODUCT_NAME = "aina";

const EXCLUDED =
  /(^|\/)(node_modules|dist|generated|__tests__|__fixtures__|fixtures|test|tests|e2e)\/|\.(test|spec|stories)\.[cm]?[jt]sx?$/u;

const EXCLUDED_ROOTS = [
  "apps/server/src/assets/",
  "apps/server/src/internal/",
  "apps/server/src/services/install/",
  "apps/server/src/services/interactions/",
  "apps/server/src/services/plugin-catalog/marketplace-publishers.ts",
  "apps/server/src/services/threads/",
  "packages/domain/src/thread-name-tags.ts",
  "packages/domain/src/code-themes/",
  "packages/domain/src/queued-message.ts",
  "plugins/agent-annotations/page-script.ts",
  "plugins/bb-guide/introduction.ts",
  "plugins/bb-harness/src/",
  "plugins/github-star/",
  "plugins/mcp-gateway/src/agent-tools.ts",
  "plugins/mcp-gateway/src/engine/",
  "plugins/mcp-gateway/src/manage-tools.ts",
  "plugins/mcp/src/mcp-handler.ts",
  "plugins/mcp/src/policy.ts",
  "plugins/mcp/src/sandbox.ts",
  "plugins/provider-claude-code/src/bridge/",
  "plugins/provider-codex/src/bridge/",
  "plugins/tasks/attachments/",
  "plugins/tasks/delegate/",
  "plugins/workflows/src/server.ts",
  "plugins/workflows/src/service.ts",
];

const PLUGIN_MANIFEST = /^plugins\/[^/]+\/package\.json$/u;

const SCOPES = [
  /^apps\/app\/src\/.*\.(?:tsx?|json)$/u,
  /^packages\/(?:shared-ui|thread-view|domain)\/src\/.*\.tsx?$/u,
  /^apps\/server\/src\/.*\.ts$/u,
  /^apps\/cli\/src\/.*\.ts$/u,
  /^packages\/templates\/src\/templates\/bb-guide-[a-z-]+\.md$/u,
  /^docs\/(?:configuration|multiple-devices|platform-support|worktrees)\.md$/u,
  /^plugins\/[^/]+\/(?!skills\/).*\.tsx?$/u,
  /^plugins\/[^/]+\/(?:src\/)?locales\/[^/]+\.json$/u,
];

export function inScope(rel) {
  if (PLUGIN_MANIFEST.test(rel))
    return !EXCLUDED_ROOTS.some((root) => rel.startsWith(root));
  return (
    !EXCLUDED.test(rel) &&
    !/(^|\/)(?:package|tsconfig[^/]*)\.json$/u.test(rel) &&
    !EXCLUDED_ROOTS.some((root) => rel.startsWith(root)) &&
    SCOPES.some((scope) => scope.test(rel))
  );
}

const TOKEN = /(?<![\w@/.$#~`:<[-])(?:bb|BB)(?![\w@/:=\]-]|\.\w)/gu;

const KEPT_NAME =
  /^\s+(?:[Cc]onnect|account|cloud|harness|(?:machine )?CLI|SDK|plugin SDK|[Dd]esktop|mobile|app|beta|Nightly|Community|registry|host[- ]daemon|invocations?)\b|^\s+command\b(?!s)|^\s+App\b|^\s*(?:帳號|账号|帐号|雲端|云端|桌面|移动|移動|行動|测试计划|測試計畫|远程连接|遠端連線)/u;

const PLUGIN_COMMANDS = [
  "acp",
  "antigravity",
  "automation",
  "hello",
  "modal",
  "pool",
  "prompts",
  "secret",
  "storage",
];

const NOUN_COMMANDS = new Set([
  "automation",
  "browser",
  "commands",
  "environment",
  "machine",
  "plugin",
  "project",
  "server",
  "settings",
  "skill",
  "terminal",
  "thread",
  "update",
  "updates",
]);

const COMMAND_CONTEXT =
  /(?:\b(?:run|running|use|with|via|by|or|and)|&&|[:(])\s*$/iu;

const SETTINGS_OR_COMMAND = /→ \w+ and\s+$/u;
const CHINESE_COMMAND_CONTEXT = /(?:通过|透過)\s*$/u;

const NAMED_COMMAND = /^\s+(?:machine install|[a-z-]+(?: [a-z-]+)? command)\b/u;

function isCommand(before, after, kind, commands) {
  if (/["'|]\s*$/u.test(before) || /^\s+\.\.\./u.test(after)) return true;
  const words = after.match(/^\s+([a-z][a-z-]*)(?:\s+(\S+))?/u);
  if (words === null) return false;
  const [, first, second] = words;
  if (!commands.has(first)) return false;
  if (!NOUN_COMMANDS.has(first)) return true;
  if (
    second !== undefined &&
    (/^[-<]/u.test(second) || commands.has(second.replace(/\W+$/u, "")))
  )
    return true;
  if (/^\s+[a-z-]+\s+[a-z-]+\s+(?:<|--)/u.test(after)) return true;
  if (SETTINGS_OR_COMMAND.test(before) || CHINESE_COMMAND_CONTEXT.test(before))
    return true;
  return (
    /^\s+[a-z][a-z-]*\.?\s*$/u.test(after) &&
    (kind === "head" || COMMAND_CONTEXT.test(before))
  );
}

export function rewriteText(text, kind, commands) {
  if (kind !== "jsx" && /^\s*(?:bb|BB)\s*$/u.test(text)) return text;
  if (/\bPATH\b|Full Disk Access|完全磁碟|完全磁盘|\bnpx bb-app\b/u.test(text))
    return text;
  const next = text.replace(TOKEN, (token, offset) => {
    const before = text.slice(0, offset);
    const after = text.slice(offset + token.length);
    if (KEPT_NAME.test(after)) return token;
    if (kind === "head" && after === ".") return token;
    if (/\b(?:requires|upstream)\s+$/u.test(before)) return token;
    if (/\b(?:a|another)\s+$/iu.test(before) && /^\s+at\b/u.test(after))
      return token;
    if (/^\)\s*=>/u.test(after)) return token;
    const afterArticle = /\b(?:an?|another|this)\s+$/iu.test(before);
    if (token === "bb" && afterArticle && NAMED_COMMAND.test(after))
      return token;
    const isNoun = token === "BB" || afterArticle;
    if (!isNoun && isCommand(before, after, kind, commands)) return token;
    if (kind === "head" && after.trim() === "" && after !== "") {
      if (before.trim() === "" || COMMAND_CONTEXT.test(before)) return token;
    }
    return PRODUCT_NAME;
  });
  return next.replace(
    new RegExp(`\\b([Aa]) (?=${PRODUCT_NAME}\\b)`, "gu"),
    "$1n ",
  );
}

function isLogCall(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isCallExpression(parent))
      return /(?:^|\.)(?:console|logger|log)\??\.\w+$/u.test(
        parent.expression.getText(),
      );
    if (ts.isStatement(parent)) return false;
  }
  return false;
}

function isAgentInstruction(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (
      ts.isCallExpression(parent) &&
      /\.agents\.(?:contributeInstructions|configure)$/u.test(
        parent.expression.getText(),
      )
    )
      return true;
  }
  return false;
}

function isIdentifierPosition(node) {
  const parent = node.parent;
  return (
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isLiteralTypeNode(parent) ||
    ts.isElementAccessExpression(parent) ||
    ts.isCaseClause(parent) ||
    ts.isTaggedTemplateExpression(parent) ||
    parent.name === node ||
    (ts.isBinaryExpression(parent) &&
      /^[!=]==?$/u.test(parent.operatorToken.getText()))
  );
}

export function segments(rel, text) {
  if (PLUGIN_MANIFEST.test(rel)) {
    return [
      ...text.matchAll(
        /"(?:description|displayName|label|title)":\s*"((?:[^"\\]|\\.)*)"/gu,
      ),
    ].map((match) => {
      const end = match.index + match[0].length - 1;
      return { start: end - match[1].length, end, kind: "text" };
    });
  }
  if (rel.endsWith(".json")) {
    return [...text.matchAll(/:\s*"((?:[^"\\]|\\.)*)"/gu)].map((match) => {
      const end = match.index + match[0].length - 1;
      return { start: end - match[1].length, end, kind: "text" };
    });
  }
  if (rel.endsWith(".md")) {
    const front = text.match(/^---\n[\s\S]*?\n---\n/u)?.[0].length ?? 0;
    const found = [];
    const code =
      /```[\s\S]*?```|`[^`]*`|^#.*$|\]\([^)]*\)|^(?: {4}| {2}bb ).*$/gmu;
    code.lastIndex = front;
    let start = front;
    for (let match = code.exec(text); match; match = code.exec(text)) {
      found.push({ start, end: match.index, kind: "jsx" });
      start = match.index + match[0].length;
    }
    found.push({ start, end: text.length, kind: "jsx" });
    return found;
  }
  const source = ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const consoleIsOutput = rel.startsWith("apps/cli/src/");
  const isSkipped = (node) =>
    (!consoleIsOutput && isLogCall(node)) || isAgentInstruction(node);
  const found = [];
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      const inCode = /^(?:code|kbd|pre)$/u.test(
        node.parent.openingElement?.tagName.getText() ?? "",
      );
      if (!inCode) found.push({ start: node.pos, end: node.end, kind: "jsx" });
    } else if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      !isIdentifierPosition(node) &&
      !isSkipped(node)
    ) {
      found.push({
        start: node.getStart() + 1,
        end: node.end - 1,
        kind: "text",
      });
    } else if (ts.isTemplateExpression(node) && !isSkipped(node)) {
      const { head, templateSpans } = node;
      found.push({
        start: head.getStart() + 1,
        end: head.end - 2,
        kind: "head",
      });
      for (const { literal } of templateSpans)
        found.push({
          start: literal.getStart() + 1,
          end: literal.end - (ts.isTemplateTail(literal) ? 1 : 2),
          kind: ts.isTemplateTail(literal) ? "text" : "head",
        });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found.sort((a, b) => a.start - b.start);
}

export function rewriteFile(rel, text, commands) {
  let result = "";
  let cursor = 0;
  const changes = [];
  for (const { start, end, kind } of segments(rel, text)) {
    const original = text.slice(start, end);
    const next = /\b(?:bb|BB)\b/u.test(original)
      ? rewriteText(original, kind, commands)
      : original;
    result += text.slice(cursor, start) + next;
    cursor = end;
    if (next !== original)
      changes.push({
        line: text.slice(0, start).split("\n").length,
        from: original,
        to: next,
      });
  }
  return { text: result + text.slice(cursor), changes };
}

export function collectCommands(files) {
  const commands = new Set(PLUGIN_COMMANDS);
  for (const [rel, text] of files) {
    if (EXCLUDED.test(rel)) continue;
    if (rel.startsWith("apps/cli/src/"))
      for (const match of text.matchAll(
        /\.(?:command|alias)\(\s*["'`]([a-z][a-z-]*)/gu,
      ))
        commands.add(match[1]);
    const plugin = rel.match(/^plugins\/([^/]+)\//u)?.[1];
    if (plugin !== undefined) commands.add(plugin);
  }
  return commands;
}

export function scan(files) {
  const commands = collectCommands(files);
  const results = [];
  for (const [rel, text] of files) {
    if (!inScope(rel)) continue;
    const result = rewriteFile(rel, text, commands);
    if (result.changes.length > 0) results.push({ rel, ...result });
  }
  return results;
}

function readTracked(root) {
  return execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(
      (rel) =>
        inScope(rel) ||
        /^(?:apps\/cli\/src\/.*\.ts|plugins\/[^/]+\/package\.json)$/u.test(rel),
    )
    .map((rel) => [rel, readFileSync(join(root, rel), "utf8")]);
}

function main() {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const results = scan(readTracked(root));
  if (process.argv.includes("--write")) {
    for (const { rel, text } of results) writeFileSync(join(root, rel), text);
    console.log(`Rewrote ${results.length} file(s).`);
    return 0;
  }
  for (const { rel, changes } of results)
    for (const { line, from } of changes)
      console.error(
        `${rel}:${line}: ${JSON.stringify(from.trim().slice(0, 160))}`,
      );
  if (results.length === 0) {
    console.log("Product name: OK");
    return 0;
  }
  console.error(
    `\nVisible copy must call the product ${PRODUCT_NAME}. Run: node scripts/check-product-name.mjs --write`,
  );
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main();
