#!/usr/bin/env node
import { parseArgs } from "node:util";
import {
  CATEGORY_CHECKS,
  checkMappings,
  classifyPath,
  createGit,
  mappingsAt,
  matches,
  needsContractTests,
  treeFiles,
} from "./lib/ci-paths.mjs";

try {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      head: { type: "string", default: "HEAD" },
      tree: { type: "string", default: "HEAD" },
      "list-unmapped": { type: "boolean", default: false },
    },
  });
  const git = createGit(process.cwd());
  if (values["list-unmapped"]) {
    const rules = mappingsAt(git, values.tree) ?? [];
    const files = treeFiles(git, values.tree);
    for (const rule of rules)
      if (!files.some((path) => matches(rule, path)))
        process.stderr.write(`Unused mapping: ${rule.category}:${rule.path}\n`);
    const unmapped = files.filter(
      (path) => !classifyPath(path, rules).category,
    );
    for (const path of unmapped) process.stdout.write(`${path}\n`);
    process.stderr.write(`${unmapped.length} unmapped paths\n`);
  } else {
    const base =
      values.base && git("merge-base", values.base, values.head).trim();
    const entries = checkMappings({ base, head: values.head });
    for (const { path, category, rule } of entries) {
      const contract = needsContractTests(path)
        ? " plus selection contract tests"
        : "";
      process.stdout.write(
        `${path}\t${category} (${rule}): ${CATEGORY_CHECKS[category]}${contract}\n`,
      );
    }
    process.stdout.write(`CI mappings OK: ${entries.length} changed paths\n`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
