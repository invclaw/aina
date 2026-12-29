import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export async function agyLauncher(
  dir: string,
  script: string,
): Promise<string> {
  if (process.platform !== "win32") {
    const binary = join(dir, "agy");
    const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'";
    writeFileSync(
      binary,
      `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`,
      { mode: 0o755 },
    );
    return binary;
  }
  const binary = join(dir, "agy.exe");
  const source = join(dir, "agy.cs");
  const compiler = join(
    process.env.SystemRoot!,
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  writeFileSync(
    source,
    `
using System;
using System.Diagnostics;

class Agy {
  static int Main() {

    string cmd = Environment.CommandLine;
    int end = cmd[0] == '"' ? cmd.IndexOf('"', 1) + 1 : cmd.IndexOf(' ');
    string tail = end < 0 ? "" : cmd.Substring(end);
    var start = new ProcessStartInfo(${JSON.stringify(process.execPath)}, ${JSON.stringify('"' + script + '"')} + tail);
    start.UseShellExecute = false;
    using (var child = Process.Start(start)) {
      child.WaitForExit();
      return child.ExitCode;
    }
  }
}`,
  );
  await promisify(execFile)(compiler, [
    "/nologo",
    "/target:exe",
    `/out:${binary}`,
    source,
  ]);
  return binary;
}

export async function fakeAgy(
  dir: string,
  envLogFile?: string,
): Promise<string> {
  const script = join(dir, "agy.mjs");
  writeFileSync(
    script,
    `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const log = ${JSON.stringify(envLogFile)};
if (log) {
  const { HOME, AGY_BIN, ELECTRON_RUN_AS_NODE, BB_AGY_NODE } = process.env;
  appendFileSync(log, [HOME, AGY_BIN, ELECTRON_RUN_AS_NODE, BB_AGY_NODE].join("|") + "\\n");
}
switch (process.argv[2]) {
  case "--version": console.log("1.5.28"); break;
  case "models": console.log("model-1 Model 1"); break;
  case "plugin": console.log("[]"); break;
  case "acp":
    for await (const line of createInterface({input: process.stdin})) {
      console.log(JSON.stringify({jsonrpc: "2.0", id: JSON.parse(line).id, result: {
        protocolVersion: 1, agentInfo: {name: "Antigravity ACP Server", version: "1.5.28"},
        agentCapabilities: {sessionCapabilities: {fork: {}}}
      }}));
      break;
    }
    process.stdin.pause();
    break;
  default: process.exitCode = 1;
}
`,
  );
  return agyLauncher(dir, script);
}
