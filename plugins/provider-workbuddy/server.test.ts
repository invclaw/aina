import {
  createFakePluginHost,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";
import workBuddy from "./server.js";

it.each([
  { fork: false, checkpointFork: false, expected: "none" },
  { fork: true, checkpointFork: false, expected: "tip" },
  { fork: true, checkpointFork: true, expected: "checkpoint" },
])(
  "probes the vendor launch and advertises $expected forks",
  async ({ fork, checkpointFork, expected }) => {
    const host = createFakePluginHost({
      pluginId: "provider-workbuddy",
      experimental_callHostRpc: () => ({
        reachable: true,
        fork,
        checkpointFork,
      }),
    });
    host.harness.sdk.stub("environments.get", async () => ({
      hostId: "host_1",
    }));
    await workBuddy(host.bb);
    const registrations = () =>
      host.harness.registrations.providerRegistrations;
    expect(registrations()).toMatchObject([
      {
        id: "acp-codebuddy",
        capabilities: {
          fork: "checkpoint",
          supportsManualCompaction: false,
          supportsNativeUserQuestion: false,
        },
      },
    ]);
    const thread = makeThreadResponse({
      id: "thr_workbuddy",
      providerId: "acp-codebuddy",
      environmentId: "env_1",
      status: "active",
    });
    await host.harness.emitThreadEvent("thread.active", { thread });
    await expect
      .poll(() => host.harness.experimental_hostRpcCalls)
      .toMatchObject([
        {
          method: "probeAgent",
          input: {
            command: "codebuddy",
            args: ["--acp"],
            dialectId: "workbuddy",
          },
        },
      ]);
    await expect
      .poll(registrations)
      .toMatchObject([
        { id: "acp-codebuddy", capabilities: { fork: expected } },
      ]);
  },
);

it("keeps explicit launch limits and replaces automatic skill roots", async () => {
  const agent = {
    id: "workbuddy",
    displayName: "WorkBuddy",
    command: "node",
    args: ["launcher.mjs", "--acp"],
    fork: "none",
    supportsNativeUserQuestion: true,
    supportsManualCompaction: true,
    nativeSkillRoots: { user: [".custom/skills"], project: [] },
  };
  const host = createFakePluginHost({
    pluginId: "provider-workbuddy",
    settings: { customAgents: JSON.stringify([agent]) },
  });
  await workBuddy(host.bb);
  expect(host.harness.registrations.providerRegistrations).toMatchObject([
    {
      id: "acp-workbuddy",
      capabilities: {
        fork: "none",
        supportsManualCompaction: true,
        supportsNativeUserQuestion: true,
      },
      experimental_nativeSkillRoots: {
        user: [{ path: ".custom/skills" }],
        project: [],
      },
      experimental_resolvesNativeRoots: false,
    },
  ]);
});
