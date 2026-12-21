import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type UserConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { bundleStats } from "./vite-bundle-stats.js";
import { splitPrefetch } from "./vite-split-prefetch.js";
import { routeModulePreload } from "./vite-route-modulepreload.js";
import { fontPreload } from "./vite-font-preload.js";
import { localeBoot } from "./vite-locale-boot.js";
import { sharedUiEnvSeam } from "./vite-shared-ui-seam.js";
import { cachedReactCompiler } from "./vite-react-compiler.js";
import { journeyChunkGroups } from "./vite-journey-chunks.js";
import { pluginZodRuntime } from "./vite-plugin-zod-runtime.js";
import { corePluginSdkApp } from "./vite-core-plugin-sdk-app.js";

const appDir = dirname(fileURLToPath(import.meta.url));
const SAFARI16_COMPAT_TARGET = [
  "chrome111",
  "edge111",
  "firefox114",
  "safari16.4",
  "ios16.4",
];

export const sharedViteConfig = {
  plugins: [
    pluginZodRuntime(),
    corePluginSdkApp(),
    sharedUiEnvSeam(),
    react(),
    cachedReactCompiler(),
    tailwindcss(),
    bundleStats(),
    localeBoot(),
    fontPreload(),
    routeModulePreload("src/views/SplitWorkspaceRoute.tsx"),
    splitPrefetch({
      "markdown-html": "src/components/ui/markdown-html.tsx",
      "queued-messages-list":
        "src/components/promptbox/banner/QueuedMessagesList.tsx",
    }),
  ],
  cacheDir: "node_modules/.vite/app",
  build: {
    target: SAFARI16_COMPAT_TARGET,
    cssTarget: SAFARI16_COMPAT_TARGET,
    reportCompressedSize: false,
    assetsInlineLimit: (filePath) =>
      filePath.includes("/workspace-open-target-icons/") ? false : undefined,
    rolldownOptions: {
      output: {
        advancedChunks: {
          groups: [
            {
              name: "boot-vendor",
              test: /node_modules/,
              tags: ["$initial"],
              priority: 2,
              minSize: 12 * 1024,
            },
            {
              name: "boot-app",
              tags: ["$initial"],
              priority: 1,
              minSize: 12 * 1024,
            },
            ...journeyChunkGroups(appDir, [
              {
                name: "workspace-route",
                entries: ["src/views/SplitWorkspaceRoute.tsx"],
              },
              {
                name: "plugin-frontend",
                entries: ["src/lib/plugin-frontend.ts"],
              },
              {
                name: "thread-and-compose",
                entries: [
                  "src/views/thread-detail/ThreadDetailView.tsx",
                  "src/views/RootComposeView.tsx",
                ],
              },
              {
                name: "plugin-sdk-thread-members",
                entries: ["src/components/plugin/plugin-sdk-thread-members.ts"],
              },
              {
                name: "thread-detail",
                entries: ["src/views/thread-detail/ThreadDetailView.tsx"],
              },
              {
                name: "root-compose",
                entries: ["src/views/RootComposeView.tsx"],
              },
            ]),
          ],
        },
      },
    },
  },
  optimizeDeps: {
    include: ["@xterm/addon-fit", "@xterm/addon-web-links", "@xterm/xterm"],
  },
  resolve: {
    conditions: ["source"],
    alias: {
      "@": resolve(appDir, "./src"),
    },
  },
} satisfies UserConfig;

export default defineConfig(sharedViteConfig);
