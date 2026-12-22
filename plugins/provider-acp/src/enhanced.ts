import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AcpAgentDefinition } from "./agents.js";

export function enhancedBin() {
  const bin = dirname(process.execPath);
  return existsSync(join(bin, "../enhanced/versions.json")) ? bin : null;
}

export function enhancedAgents(bin: string): AcpAgentDefinition[] {
  return [
    {
      id: "acp-cursor-sdk",
      displayName: "Cursor SDK",
      icon: "provider-acp/registry-cursor",
      signInCommand:
        "'" + join(bin, "bb-cursor").replaceAll("'", "'\\''") + "' login",
      installUrl: "https://cursor.com/docs/sdk/typescript",
      visibility: "installed",
      fork: "checkpoint",
      supportsSessionImport: true,
      enhanced: "cursor",
      launch: {
        displayName: "Cursor SDK",
        command: join(bin, "bb-cursor"),
        args: [],
        env: {},
        nativeSkillRoots: {
          user: [".cursor/skills"],
          project: [".cursor/skills"],
        },
      },
    },
  ];
}
