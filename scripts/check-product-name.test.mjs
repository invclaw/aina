import assert from "node:assert/strict";
import test from "node:test";
import { inScope, rewriteFile, rewriteText } from "./check-product-name.mjs";

const commands = new Set([
  "status",
  "server",
  "unlock",
  "plugin",
  "install",
  "project",
  "list",
  "settings",
  "guide",
  "environment",
  "commands",
  "thread",
  "updates",
  "pool",
]);

await test("product copy says aina", () => {
  for (const [input, kind, expected] of [
    ["Update bb now?", "text", "Update aina now?"],
    ["Open a BB thread", "text", "Open an aina thread"],
    ["requires a BB project thread", "text", "requires an aina project thread"],
    ["Link a bb project thread", "text", "Link an aina project thread"],
    ["從 bb 移除", "text", "從 aina 移除"],
    [
      "Move the bb server to another machine",
      "text",
      "Move the aina server to another machine",
    ],
    ["Updated bb to ", "head", "Updated aina to "],
  ])
    assert.equal(rewriteText(input, kind, commands), expected);
});

await test("commands, upstream services and identifiers stay bb", () => {
  for (const [input, kind] of [
    ["If it stops, run bb server unlock here.", "text"],
    ["Run bb status", "text"],
    ["or run bb plugin install <source>.", "text"],
    ["Settings → Updates and bb updates still list them.", "text"],
    ["export or import server data with bb server.", "text"],
    ["並透過 bb server 匯出或匯入伺服器資料。", "text"],
    ["Use bb thread clear <id> to start a new session.", "text"],
    ["Connect through bb connect", "text"],
    ["Install the bb CLI", "text"],
    ["No installed bb machine CLI is available.", "text"],
    ["在 bb 桌面應用程式", "text"],
    ["Add the folder to your PATH to use bb", "text"],
    ["Start bb with npx bb-app", "text"],
    ["bb", "text"],
    ["bb ", "head"],
    ["bb.", "head"],
    ["Run bb pool status before disabling", "text"],
    ["A bb machine install adds its own", "text"],
    ["A bb plugin command run in this thread asks.", "text"],
    ["登入 bb 帳號", "text"],
    ["開啟 bb App 並掃描", "text"],
  ])
    assert.equal(rewriteText(input, kind, commands), input);
});

await test("source rewriting touches only visible copy and is idempotent", () => {
  const kept = [
    'import x from "bb";',
    'const same = kind === "bb";',
    'console.error("bb failed");',
  ].join("\n");
  const source = `${kept}\nexport const view = <p>Welcome to bb today <code>bb</code></p>;\n`;
  const result = rewriteFile("apps/app/src/x.tsx", source, commands);
  assert.equal(
    result.text,
    `${kept}\nexport const view = <p>Welcome to aina today <code>bb</code></p>;\n`,
  );
  assert.deepEqual(
    rewriteFile("apps/app/src/x.tsx", result.text, commands).changes,
    [],
  );
});

await test("CLI console output is visible copy", () => {
  const source = "console.log(`Updating bb to ${version}. Run bb status.`);\n";
  assert.equal(
    rewriteFile("apps/cli/src/x.ts", source, commands).text,
    "console.log(`Updating aina to ${version}. Run bb status.`);\n",
  );
});

await test("plugin manifests change only their display text", () => {
  const source =
    '{\n  "name": "bb-plugin-x",\n  "description": "Browse in BB.",\n  "engines": { "bb": ">=0.0" },\n  "bb": { "server": "bb" }\n}\n';
  assert.equal(
    rewriteFile("plugins/x/package.json", source, commands).text,
    source.replace("Browse in BB.", "Browse in aina."),
  );
});

await test("agent instructions keep bb while settings beside them are renamed", () => {
  const source = [
    'const label = "Use BB remotely";',
    "bb.agents.contributeInstructions(() => {",
    "  return `Viewing this bb at ${url}. ` + 'Open BB chat.';",
    "});",
    'bb.agents.configure(() => ({ instructions: "Shown in BB chat." }));',
    "",
  ].join("\n");
  assert.equal(
    rewriteFile("plugins/x/server.ts", source, commands).text,
    source.replace("Use BB remotely", "Use aina remotely"),
  );
});

await test("agent prompts, tests and persisted values are out of scope", () => {
  for (const rel of [
    "apps/app/src/a.tsx",
    "plugins/tasks/app.tsx",
    "plugins/tasks/locales/zh-TW.json",
    "plugins/tasks/package.json",
  ])
    assert.equal(inScope(rel), true);
  for (const rel of [
    "plugins/bb-harness/src/system-prompt.ts",
    "plugins/github-star/app.tsx",
    "plugins/bb-guide/skills/x/example.ts",
    "apps/app/package.json",
    "apps/app/src/a.test.tsx",
    "packages/domain/src/queued-message.ts",
    "apps/server/src/services/plugin-catalog/marketplace-publishers.ts",
  ])
    assert.equal(inScope(rel), false);
});
