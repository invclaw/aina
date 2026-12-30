import { execFileSync } from "node:child_process";
import { globSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { expect, it } from "vitest";

const root = dirname(import.meta.dirname);
const vitest = join(
  dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
  "vitest.mjs",
);

function collect(...filters: string[]): string[] {
  const output = execFileSync(
    process.execPath,
    [vitest, "list", "--filesOnly", "--json", ...filters],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, BB_CI_TEST_SHARD: "" },
      timeout: 30_000,
    },
  );
  const files: unknown = JSON.parse(output);
  if (!Array.isArray(files)) throw new Error("Expected Vitest file list");
  return files
    .map((entry) => {
      if (typeof entry?.file !== "string")
        throw new Error("Expected Vitest file path");
      return relative(root, entry.file);
    })
    .sort();
}

it("collects every server test exactly once and keeps cross-plugin tools in fast CI", () => {
  const full = collect();
  const regular = collect("--project=!@bb/server:harness*");
  const harness = collect("--project=@bb/server:harness*");
  expect(full).toEqual(
    globSync(["src/**/*.test.ts", "test/**/*.test.ts"], { cwd: root }).sort(),
  );
  expect([...regular, ...harness].sort()).toEqual(full);
  expect(regular).toContain(
    join("test", "providers", "bb-harness-plugin-tools.test.ts"),
  );
  expect(harness).toContain(
    join("test", "providers", "bb-harness-joined.test.ts"),
  );
}, 100_000);
