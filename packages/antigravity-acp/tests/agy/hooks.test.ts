import { afterEach, expect, test } from "bun:test";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildAntigravityAcp } from "../../scripts/build.mjs";
import { probeAgyCli } from "../../src/agy/cli";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true });
});

async function fixture() {
  const home = mkdtempSync(join(tmpdir(), "bb hooks "));
  homes.push(home);
  const { pluginDir, bbVersion } = await buildAntigravityAcp({
    outDir: join(home, "release"),
  });
  const installed = join(home, "installed");
  const binary = join(home, "agy");
  writeFileSync(
    binary,
    `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.6.1;;
  "models ") echo 'model-1 Model 1';;
  "acp ") read -r line; echo '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"version":"1.6.1"},"agentCapabilities":{"sessionCapabilities":{"fork":{}}}}}';;
  "plugin list")
    printf '[{"name":"other","enabled":true,"hooks":["other"]}'
    if [ -d "$HOME/installed" ] || [ -f "$HOME/dangling" ]; then
      printf ',{"name":"agy-acp-steer","enabled":true,"path":"%s/installed","hooks":["agy-acp-steer"]}' "$HOME"
    fi
    echo ']';;
  "plugin install")
    echo "$3" >> "$HOME/installs"
    if [ -f "$HOME/fail" ]; then echo 'disk full' >&2; exit 1; fi
    rm -rf "$HOME/installed" && cp -R "$3" "$HOME/installed"
    if [ -f "$HOME/corrupt" ]; then echo broken > "$HOME/installed/hooks.json"; fi;;
  *) exit 1;;
esac`,
    { mode: 0o755 },
  );
  const probe = (hookBundleDir = pluginDir) =>
    probeAgyCli({
      env: { HOME: home, AGY_BIN: binary, PATH: "/bin:/usr/bin" },
      hookBundleDir,
    });
  return { home, installed, pluginDir, bbVersion, probe };
}

const unixTest = test.skipIf(process.platform === "win32");
unixTest("repairs a dangling registration once", async () => {
  const { home, probe, pluginDir } = await fixture();
  writeFileSync(join(home, "dangling"), "");
  expect((await probe()).hookProbe?.repair).toBe("repaired");
  expect((await probe()).hookProbe?.available).toBe(true);
  expect(readFileSync(join(home, "installs"), "utf8")).toBe(`${pluginDir}\n`);
});

unixTest(
  "diagnoses broken bundle before changing the installed plugin",
  async () => {
    const { home, probe, pluginDir } = await fixture();
    writeFileSync(join(pluginDir, "hooks.json"), "broken");
    const diagnostic = await probe();
    expect(diagnostic.hookProbe?.repair).toBeUndefined();
    expect(diagnostic.capabilities.scheduling.reason).toMatch(
      /Reinstall BB\.$/,
    );
    expect(await Bun.file(join(home, "installs")).exists()).toBe(false);
  },
);
unixTest(
  "rejects a successful install with broken files, reports repair errors and recovers",
  async () => {
    const { home, probe } = await fixture();
    writeFileSync(join(home, "corrupt"), "");
    const damaged = await probe();
    expect(damaged.hookProbe?.repair).toBe("failed");
    expect(damaged.capabilities.steering.available).toBe(false);
    rmSync(join(home, "corrupt"));
    writeFileSync(join(home, "fail"), "");
    const failed = await probe();
    expect(failed.status).toBe("ready");
    expect(failed.capabilities.chat.available).toBe(true);
    expect(failed.capabilities.checkpointFork.available).toBe(true);
    for (const capability of [
      failed.capabilities.steering,
      failed.capabilities.scheduling,
    ]) {
      expect(capability.available).toBe(false);
      expect(capability.reason).toMatch(/disk full.*repair/);
    }
    rmSync(join(home, "fail"));
    const recovered = await probe();
    expect(recovered.capabilities.steering.available).toBe(true);
    expect(recovered.capabilities.scheduling.available).toBe(true);
    expect(recovered.statusMessage).toBeNull();
  },
);

unixTest(
  "preserves a same-name plugin with different commands and unrelated registrations",
  async () => {
    const { home, installed, probe } = await fixture();
    cpSync(join(import.meta.dirname, "../../plugin"), installed, {
      recursive: true,
    });
    writeFileSync(join(installed, "hooks.json"), "custom");
    const diagnostic = await probe();
    expect(diagnostic.capabilities.steering.reason).toMatch(/conflict/);
    expect(readFileSync(join(installed, "hooks.json"), "utf8")).toBe("custom");
    expect(await Bun.file(join(home, "installs")).exists()).toBe(false);
  },
);

unixTest(
  "adopts a matching manual install once and repairs damage after relocation",
  async () => {
    const { home, installed, pluginDir, bbVersion, probe } = await fixture();
    cpSync(join(import.meta.dirname, "../../plugin"), installed, {
      recursive: true,
    });
    cpSync(
      join(import.meta.dirname, "manual-schedule-hook.ts.txt"),
      join(installed, "schedule-hook.ts"),
    );
    expect((await probe()).hookProbe?.repair).toBe("adopted");
    expect(readFileSync(join(installed, "bb-version"), "utf8")).toBe(bbVersion);
    const moved = join(home, "new release");
    renameSync(pluginDir, moved);
    writeFileSync(join(installed, "schedule-hook.ts"), "broken");
    expect((await probe(moved)).hookProbe?.repair).toBe("repaired");
    expect(readFileSync(join(installed, "schedule-hook.ts"))).toEqual(
      readFileSync(join(moved, "schedule-hook.ts")),
    );
    expect((await probe(moved)).hookProbe?.available).toBe(true);
    expect(readFileSync(join(home, "installs"), "utf8")).toBe(
      `${pluginDir}\n${moved}\n`,
    );
  },
);
