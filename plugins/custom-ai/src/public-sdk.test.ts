import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { experimental_scanPublicSdkOnly } from "@get-bb/plugin-sdk/testing";

const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

describe("public SDK boundary", () => {
  it("uses only public plugin SDK imports and dependencies", () => {
    const report = experimental_scanPublicSdkOnly(packageRoot, {
      allow: [/^(?:\.\.\/)+vitest\.shared\.js$/u],
    });
    expect(report.violations).toEqual([]);
    expect(
      report.privateDependencies.filter((dep) => dep !== "@bb/plugin-build"),
    ).toEqual([]);
  });
});
