import * as fs from "node:fs";
import * as path from "node:path";

export function downloadedAgyPath(): string {
  const exe = process.platform === "win32" ? "agy.exe" : "agy";
  const isSea =
    !process.execPath.endsWith("bun") && !process.execPath.endsWith("bun.exe");
  if (isSea) {
    return path.join(path.dirname(process.execPath), exe);
  }
  const dir = import.meta.dir;
  const packageRoot =
    path.basename(dir) === "agy" && path.basename(path.dirname(dir)) === "src"
      ? path.resolve(dir, "..", "..")
      : dir;
  return path.join(packageRoot, "bin", exe);
}

export function resolveAgyBinary(): string {
  const downloaded = downloadedAgyPath();
  try {
    fs.accessSync(downloaded, fs.constants.X_OK);
    return downloaded;
  } catch {
    return (
      process.env.AGY_BIN || (process.platform === "win32" ? "agy.exe" : "agy")
    );
  }
}
