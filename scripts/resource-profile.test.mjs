import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { selectResources, detectResources } from "./resource-profile.mjs";
const G = 1024 ** 3;
const host = { effectiveCpus: 32, totalBytes: 62 * G, availableBytes: 42 * G };
for (const supported of [true, false])
  await test(
    `package scope ${supported ? "disables systemd argument expansion" : "omits the expansion flag on older systemd"}`,
    { skip: process.platform !== "linux" },
    async () => {
      const directory = mkdtempSync(join(tmpdir(), "bb-scope-"));
      const bus = createServer();
      try {
        const bin = join(directory, "bin");
        const argsFile = join(directory, "args");
        const wrapper = join(directory, "run-resource-isolated");
        mkdirSync(bin);
        writeFileSync(
          wrapper,
          readFileSync(
            new URL("./run-resource-isolated", import.meta.url),
            "utf8",
          ).replace(
            "unit_name='bb-local-verification'",
            "unit_name='bb-scope-fixture'",
          ),
          { mode: 0o755 },
        );
        for (const name of ["resource-runtime.mjs", "resource-profile.mjs"])
          copyFileSync(
            new URL(`./${name}`, import.meta.url),
            join(directory, name),
          );
        writeFileSync(
          join(bin, "systemctl"),
          "#!/bin/sh\nprintf 'not-found\\n'\n",
          { mode: 0o755 },
        );
        writeFileSync(
          join(bin, "systemd-run"),
          `#!/bin/sh\nif [ "$1" = --help ]; then printf '%s\\n' '${supported ? "--expand-environment=BOOL" : "--scope"}'; exit 0; fi\nprintf '%s\\n' "$@" > '${argsFile}'\n`,
          { mode: 0o755 },
        );
        bus.listen(join(directory, "bus"));
        await once(bus, "listening");
        const env = {
          ...process.env,
          BB_CI_QUEUE: "0",
          PATH: `${bin}:${process.env.PATH}`,
          XDG_RUNTIME_DIR: directory,
        };
        delete env.BB_FORK_CGROUP_PLAN;
        const child = spawn(
          wrapper,
          ["--profile", "package", "--", "echo", "${literal}"],
          { env, stdio: ["ignore", "ignore", "pipe"] },
        );
        let stderr = "";
        child.stderr.setEncoding("utf8").on("data", (chunk) => {
          stderr += chunk;
        });
        const [status] = await once(child, "close");
        assert.equal(status, 0, stderr);
        const args = readFileSync(argsFile, "utf8").trimEnd().split("\n");
        const options = args.slice(0, args.indexOf("env"));
        assert.equal(options.includes("--expand-environment=no"), supported);
        assert.equal(args.at(-1), "${literal}");
      } finally {
        bus.close();
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
await test("large and small hosts retain reserve and use effective capacity", () => {
  const large = selectResources(host);
  assert.equal(large.cpuQuotaPercent, 1600);
  assert.equal(large.workers, 8);
  assert.equal(large.memoryMaxBytes, 31 * G);
  assert.equal(large.memoryHighBytes, 27.875 * G);
  const small = selectResources({
    effectiveCpus: 2,
    totalBytes: 4 * G,
    availableBytes: 2 * G,
  });
  assert.equal(small.cpuQuotaPercent, 100);
  assert.equal(small.workers, 1);
  assert.equal(small.memoryMaxBytes, G);
  assert.equal(small.memoryHighBytes, 0.875 * G);
  assert.throws(
    () => selectResources({ ...host, availableBytes: G }),
    /memory/,
  );
});
await test("overrides cannot bypass effective limits or reserve", () => {
  assert.equal(
    selectResources(host, { BB_RESOURCE_VITEST_WORKERS: "2" }).workers,
    2,
  );
  for (const env of [
    { BB_RESOURCE_MEMORY_MAX_BYTES: String(60 * G) },
    { BB_RESOURCE_CPU_QUOTA_PERCENT: "3300" },
    { BB_RESOURCE_VITEST_WORKERS: "20" },
    { BB_RESOURCE_CPU_QUOTA_PERCENT: "NaN" },
  ])
    assert.throws(() => selectResources(host, env));
});
await test("cgroup headroom must leave the minimum budget after reserve", () => {
  const MiB = 1024 ** 2;
  const constrained = { ...host, cgroupHeadroomBytes: 640 * MiB };
  assert.equal(selectResources(constrained).memoryMaxBytes, 512 * MiB);
  const below = { ...host, cgroupHeadroomBytes: 639 * MiB };
  assert.throws(() => selectResources(below), /Insufficient safe memory/);
  assert.throws(
    () =>
      selectResources(below, {
        BB_RESOURCE_MEMORY_MAX_BYTES: String(512 * MiB),
      }),
    /unsafe memory override/,
  );
});

await test("ancestor quotas and memory usage constrain selection even if child is unlimited", () => {
  const read = (p) => {
    if (p === "/proc/meminfo") return "MemAvailable: 44040192 kB\n";
    if (p === "/proc/self/cgroup") return "0::/parent/child\n";
    if (p === "/sys/fs/cgroup/cpu.max") {
      const error = new Error("Root has no cpu.max");
      error.code = "ENOENT";
      throw error;
    }
    if (p.endsWith("cpu.max"))
      return p.includes("/parent/cpu.max") ? "150000 100000" : "max 100000";
    if (p.endsWith("memory.current")) return String(G);
    if (p.endsWith("memory.max"))
      return p.includes("/parent/memory.max") ? String(5 * G) : "max";
    if (p.endsWith("memory.high")) return "max";
    throw new Error(p);
  };
  const detected = detectResources({
    read,
    effectiveCpus: 32,
    totalBytes: 62 * G,
  });
  assert.equal(detected.effectiveCpus, 1.5);
  assert.equal(detected.cgroupHeadroomBytes, 4 * G);
  const chosen = selectResources(detected);
  assert.equal(chosen.cpuQuotaPercent, 75);
  assert.ok(chosen.memoryMaxBytes <= 3.2 * G);
});

await test("ancestor memory high and unavailable headroom are enforced", () => {
  const selected = selectResources({ ...host, cgroupHeadroomBytes: 2 * G });
  assert.ok(selected.memoryMaxBytes <= 1.6 * G);
  assert.throws(
    () => selectResources({ ...host, cgroupHeadroomBytes: 0 }),
    /headroom/,
  );
});

await test("disabled child controllers inherit verifiable ancestor limits while unreadable metadata refuses detection", () => {
  const read = (p) => {
    if (p === "/proc/meminfo") return "MemAvailable: 44040192 kB\n";
    if (p === "/proc/self/cgroup") return "0::/parent/child\n";
    if (p.endsWith("/child/cgroup.events")) return "populated 1\n";
    if (p.endsWith("/parent/cgroup.subtree_control")) return "";
    if (p.includes("/child/")) {
      const error = new Error("controller disabled");
      error.code = "ENOENT";
      throw error;
    }
    if (p.endsWith("cpu.max")) return "200000 100000";
    if (p.endsWith("memory.current")) return String(G);
    if (p.endsWith("memory.max")) return String(5 * G);
    if (p.endsWith("memory.high")) return "max";
    throw new Error(p);
  };
  const detected = detectResources({
    read,
    effectiveCpus: 32,
    totalBytes: 62 * G,
  });
  assert.equal(detected.effectiveCpus, 2);
  assert.equal(detected.cgroupHeadroomBytes, 4 * G);
  assert.throws(
    () =>
      detectResources({
        read: (p) =>
          p.endsWith("cgroup.subtree_control")
            ? (() => {
                throw Error("metadata unavailable");
              })()
            : read(p),
        effectiveCpus: 32,
        totalBytes: 62 * G,
      }),
    /metadata unavailable/,
  );
});

await test("a container cgroup namespace root reports its own limits instead of failing", () => {
  const read = (p) => {
    if (p === "/proc/meminfo") return "MemAvailable: 1048576 kB\n";
    if (p === "/proc/self/cgroup") return "0::/\n";
    if (p === "/sys/fs/cgroup/cpu.max") return "100000 100000";
    if (p === "/sys/fs/cgroup/memory.current") return String(512 * 1024 ** 2);
    if (p === "/sys/fs/cgroup/memory.max") return String(2 * 1024 ** 3);
    if (p === "/sys/fs/cgroup/memory.high") return "max";
    if (p.endsWith("cgroup.events")) return "populated 1\n";
    throw new Error(p);
  };
  const detected = detectResources({
    read,
    effectiveCpus: 32,
    totalBytes: 64 * 1024 ** 3,
  });
  assert.equal(detected.effectiveCpus, 1);
  assert.equal(detected.availableBytes, 1024 ** 2 * 1024);
  assert.equal(detected.cgroupHeadroomBytes, 1.5 * 1024 ** 3);
  assert.equal(detected.ancestors.length, 1);
});
