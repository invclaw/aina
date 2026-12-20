import { expect, test } from "vitest";
import type { AgyDiagnostic } from "./rpc.js";
import { formatAdapterRuntime, formatAdapterSqlite } from "./runtime-format.js";

const runtime: NonNullable<AgyDiagnostic["adapter"]["runtime"]> = {
  kind: "node" as const,
  nodeVersion: "24.22.1",
  electronVersion: null,
  platform: "linux",
  arch: "x64",
  execPath: "/runtime/bin/node",
  sqlite: { available: true, version: "3.53.4", reason: null },
};

test("formats Node and Electron runtime versions consistently", () => {
  expect(formatAdapterRuntime(runtime)).toBe("Node 24.22.1");
  expect(
    formatAdapterRuntime({
      ...runtime,
      kind: "electron",
      electronVersion: "45.6.1",
    }),
  ).toBe("Electron 45.6.1 (Node 24.22.1)");
  expect(
    formatAdapterRuntime({
      ...runtime,
      kind: "electron",
      electronVersion: null,
    }),
  ).toBe("Electron unknown (Node 24.22.1)");
});

test("formats SQLite availability and absence of runtime data", () => {
  expect(formatAdapterSqlite(runtime)).toBe("node:sqlite 3.53.4");
  expect(
    formatAdapterSqlite({
      ...runtime,
      sqlite: { available: false, version: null, reason: "disabled" },
    }),
  ).toBe("node:sqlite unavailable");
  expect(formatAdapterRuntime(null)).toBeNull();
  expect(formatAdapterSqlite(null)).toBeNull();
});
