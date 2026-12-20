import {
  defineWorkspaceTestConfig,
  sharedWorkerProjects,
} from "../../vitest.shared.js";

export default defineWorkspaceTestConfig({
  resolve: { tsconfigPaths: true },
  test: {
    silent: "passed-only",
    globalSetup: ["@get-bb/plugin-sdk/testing/vitest-global-setup"],
    projects: sharedWorkerProjects({
      pkgDir: __dirname,
      name: "bb-plugin-bb--provider-antigravity",
      include: ["**/*.test.{ts,tsx}"],
    }),
  },
});
