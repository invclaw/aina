import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, writeFile, rm, mkdtemp } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const sdk = resolve(root, "../../packages/plugin-sdk");
if (!process.argv[2]) throw new Error("Pass a new output directory");
const target = resolve(process.argv[2]);
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
delete manifest.devDependencies;
delete manifest.scripts;
await mkdir(target);
for (const entry of ["icon.svg", "skills", "src", "server.ts"]) {
  await cp(join(root, entry), join(target, entry), {
    recursive: true,
    filter: (file) =>
      !file.endsWith(".test.ts") && !file.endsWith(".fixture.mjs"),
  });
}
const staging = await mkdtemp(join(target, "sdk-"));
try {
  const pkg = JSON.parse(await readFile(join(sdk, "package.json"), "utf8"));
  for (const entry of Object.values(pkg.exports))
    if (entry && typeof entry === "object") delete entry.source;
  for (const file of pkg.files)
    await cp(join(sdk, file), join(staging, file), { recursive: true });
  await writeFile(join(staging, "package.json"), JSON.stringify(pkg));
  const archive = execFileSync(
    "npm",
    ["pack", "--silent", "--ignore-scripts", "--pack-destination", target],
    { cwd: staging, encoding: "utf8" },
  ).trim();
  manifest.dependencies["@get-bb/plugin-sdk"] = "file:" + archive;
  await writeFile(
    join(target, "package.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
} finally {
  await rm(staging, { recursive: true, force: true });
}
