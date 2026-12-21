import { existsSync } from "node:fs";
import { join } from "node:path";

export function relatedTests(dir, paths) {
  const tests = new Set();
  for (const path of paths) {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*\.[cm]?[jt]sx?$/u.test(path)) return [];
    const candidates = /\.test\.[cm]?[jt]sx?$/u.test(path)
      ? [path]
      : ["ts", "tsx", "mjs", "js"].map((ext) =>
          path.replace(/\.[^.]+$/u, ".test." + ext),
        );
    if (path.startsWith("src/"))
      candidates.push(...candidates.map((name) => "test/" + name.slice(4)));
    const existing = candidates.filter((file) => existsSync(join(dir, file)));
    if (!existing.length) return [];
    for (const file of existing) tests.add(file);
  }
  return [...tests];
}
