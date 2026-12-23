import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function cliAccount({ machineCli, service }) {
  const { home, dataDir } =
    machineCli === undefined
      ? { home: homedir(), dataDir: service.dataDir }
      : (machineCli ?? {});
  for (const [key, path] of Object.entries({ home, dataDir })) {
    if (typeof path !== "string" || !isAbsolute(path) || /[:\r\n]/.test(path))
      throw new Error(`Configure machineCli.${key} with an absolute path`);
  }
  return { home, dataDir };
}

export function replacementDropIn({ dropIn, oldDirectory, target, release }) {
  const starts = dropIn
    .split("\n")
    .filter((line) => /^ExecStart=.+/.test(line));
  if (
    starts.length !== 1 ||
    !dropIn.includes(`WorkingDirectory=${oldDirectory}\n`)
  )
    throw new Error(
      "Expected one ExecStart and the actual WorkingDirectory in the selected drop-in",
    );
  const command = starts[0];
  const installed =
    command.split(" ")[0] === `ExecStart=${oldDirectory}/bin/bb-app`;
  if (installed !== release)
    throw new Error("Source and installed-release targets must not be mixed");
  const sourceEntry = command
    .split(" ")
    .find((token) =>
      [
        "scripts/start-bb.mjs",
        "scripts/start-bb-launcher.mjs",
        "packages/bb-app/src/bin/bb-app.ts",
        "packages/bb-app/dist/bb-app.js",
      ].some(
        (entry) => token === entry || token === `${oldDirectory}/${entry}`,
      ),
    );
  if (!release && !sourceEntry)
    throw new Error("ExecStart does not identify a supported source launcher");
  const replacement = release
    ? command.replace(
        `ExecStart=${oldDirectory}/bin/bb-app`,
        `ExecStart=${target}/bin/bb-app`,
      )
    : command.replace(
        ` ${sourceEntry}`,
        ` ${sourceEntry.replace(`${oldDirectory}/`, `${target}/`)}`,
      );
  return dropIn
    .replace(
      `WorkingDirectory=${oldDirectory}\n`,
      `WorkingDirectory=${target}\n`,
    )
    .replace(command, replacement);
}

const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [configPath, targetArg, source] = process.argv.slice(2);
  if (!configPath || !targetArg || !/^[a-f0-9]{40}$/.test(source ?? ""))
    throw new Error(
      "Usage: node scripts/fork-cutover.mjs <config.json> <target-directory> <source-sha>",
    );
  const { service, machineCli } = JSON.parse(readFileSync(configPath, "utf8"));
  for (const key of ["systemdUnit", "systemdDropInPath"])
    if (typeof service?.[key] !== "string" || /[\r\n]/.test(service[key]))
      throw new Error(`Invalid service.${key}`);
  for (const key of ["serverPort", "hostDaemonPort"])
    if (
      !Number.isInteger(service[key]) ||
      service[key] < 1 ||
      service[key] > 65535
    )
      throw new Error(`Invalid service.${key}`);
  const { home } = cliAccount({ machineCli, service });
  const cliUid = statSync(home).uid;
  const target = resolve(targetArg);
  const show = (property) =>
    execFileSync(
      "systemctl",
      ["show", service.systemdUnit, "-p", property, "--value"],
      { encoding: "utf8" },
    ).trim();
  const oldDirectory = show("WorkingDirectory");
  if (!oldDirectory || /\s/.test(oldDirectory + target))
    throw new Error(
      "Expected nonempty unquoted source/package paths without whitespace",
    );
  const dropIn = readFileSync(service.systemdDropInPath, "utf8");
  const release = (() => {
    try {
      return JSON.parse(readFileSync(`${target}/release.json`, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  })();
  if (release && !/^[a-f0-9]{40}$/.test(release.source ?? ""))
    throw new Error("Invalid Release source manifest");
  const actualSource =
    release?.source ??
    execFileSync("git", ["-C", target, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  if (actualSource !== source)
    throw new Error("Target source SHA does not match the verified release");
  const replacement = replacementDropIn({
    dropIn,
    oldDirectory,
    target,
    release: Boolean(release),
  });
  const command = dropIn
    .split("\n")
    .find((line) => /^ExecStart=.+/.test(line))
    .slice("ExecStart=".length);
  if (!show("ExecStart").includes(`argv[]=${command} ;`))
    throw new Error(
      "Selected drop-in is not the installed ExecStart; inspect the winning unit configuration",
    );
  const unit = quote(service.systemdUnit);
  const path = quote(service.systemdDropInPath);
  const cliScript = fileURLToPath(
    new URL("./fork-machine-cli.mjs", import.meta.url),
  );
  const cliNode = release
    ? resolve(target, "bin/node")
    : service.nodeExecutable;
  if (typeof cliNode !== "string" || !isAbsolute(cliNode))
    throw new Error("Configure service.nodeExecutable with an absolute path");
  const cliCommand = (action) =>
    `sudo -u '#${cliUid}' -- ${quote(cliNode)} ${quote(cliScript)} ${action} ${quote(resolve(configPath))} ${quote(target)}`;
  process.stdout.write(
    `Read-only plan; this command does not apply it. A BB thread may initiate cutover through an independent systemd task after checking the built-in restart recovery setting. Follow .bb/skills/local-release/SKILL.md; the task must finish stop, backup, start, verification and rollback without BB.\nExpected source: ${source}\nBefore stopping the unit (set CLI_BACKUP to an unused absolute path under a private directory writable by the CLI account):\n${cliCommand("check")}\nNew drop-in:\n${replacement}\nAfter stopping the old unit and backing up, before starting the target:\n${cliCommand("install")} "$CLI_BACKUP"\nprintf %s ${quote(replacement)} | sudo tee ${path} >/dev/null\nsudo systemctl daemon-reload\nsudo systemctl start ${unit}\nsystemctl show ${unit} -p ExecStart -p WorkingDirectory -p ActiveState -p NRestarts\ncurl -fsS http://127.0.0.1:${service.serverPort}/health\ncurl -fsS http://127.0.0.1:${service.hostDaemonPort}/health\n${cliCommand("verify")}\nRollback after stopping the new unit (restore both CLI entries and the old drop-in):\n${cliCommand("restore")} "$CLI_BACKUP"\nprintf %s ${quote(dropIn)} | sudo tee ${path} >/dev/null\nsudo systemctl daemon-reload\nsudo systemctl start ${unit}\n`,
  );
}
