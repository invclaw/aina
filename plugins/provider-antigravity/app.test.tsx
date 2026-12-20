// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { afterEach, expect, it } from "vitest";
import type { AgyDiagnostic } from "./src/rpc.js";

afterEach(cleanup);

const sampleDiagnostic: AgyDiagnostic = {
  status: "ready",
  statusMessage: null,
  resolution: {
    ok: true,
    path: "/usr/local/bin/agy",
    source: "path",
    configuredPath: null,
  },
  executablePath: "/usr/local/bin/agy",
  executableSource: "path",
  configuredPath: null,
  installedVersion: "1.6.1",
  baselineVersion: "1.5.28",
  meetsBaseline: true,
  outdated: false,
  loginCommand: "/usr/local/bin/agy login",
  capabilities: {
    chat: { available: true, reason: null },
    tipFork: { available: true, reason: null },
    checkpointFork: { available: true, reason: null },
    steering: { available: true, reason: null },
    scheduling: { available: true, reason: null },
  },
  forkProbe: {
    supported: true,
    checkpointSupported: true,
    acpVersion: "1.6.1",
    reason: null,
    acpReachable: true,
  },
  hookProbe: {
    available: true,
    status: "ready",
    entry: null,
    reason: null,
  },
  modelsProbe: {
    ok: true,
    authenticated: true,
    models: [{ value: "claude-sonnet-5-5-low", name: "Claude Sonnet 5.5" }],
    reason: null,
  },
  adapter: {
    available: true,
    version: "1.2.0",
    entry: "/opt/bb/antigravity-acp/agy-entry.mjs",
    hookBundleDir: "/opt/bb/antigravity-acp/plugin",
    reason: null,
    fix: null,
    runtime: {
      kind: "node",
      nodeVersion: "24.22.1",
      electronVersion: null,
      platform: "linux",
      arch: "x64",
      execPath: "/opt/bb/bin/node",
      sqlite: { available: true, version: "3.53.4", reason: null },
    },
  },
};

it("renders the official color mark and monochrome fallback without loading ACP providers", async () => {
  const app = await loadPluginApp(() => import("./app"));
  const registration = app.providerIcons.find(
    (entry) => entry.providerKind === "agent" && entry.providerId === "acp-agy",
  );
  expect(registration).toBeDefined();
  expect(app.settingsSections).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "antigravity", title: "Antigravity" }),
    ]),
  );
  const Icon = registration!.icon;
  const view = render(<Icon className="size-4" />);
  try {
    expect(
      view.container.querySelectorAll(
        ".bb-provider-multicolor-art radialGradient",
      ),
    ).toHaveLength(4);
    expect(
      view.container.querySelector(".bb-provider-monochrome-art"),
    ).not.toBeNull();
  } finally {
    view.unmount();
  }
});

it("renders Antigravity settings with 16px touch-editable typography and runs path, redetect, and repair RPCs", async () => {
  const app = await loadPluginApp(() => import("./app"));
  const repaired: AgyDiagnostic = {
    ...sampleDiagnostic,
    hookProbe: {
      available: true,
      status: "ready",
      entry: null,
      reason: null,
      repair: "repaired",
    },
  };
  const slot = renderSlot(
    app.settingsSections[0]!,
    {},
    {
      rpc: {
        status: () => sampleDiagnostic,
        setPath: (input) => ({
          ...sampleDiagnostic,
          configuredPath: (input as { path: string | null }).path,
          executablePath:
            (input as { path: string | null }).path ?? "/usr/local/bin/agy",
        }),
        redetect: () => sampleDiagnostic,
        repair: () => repaired,
      },
    },
  );

  const input = await slot.findByRole("textbox", {
    name: "Antigravity CLI path",
  });
  expect(input.className).toContain("pointer-coarse:text-editable!");
  expect(await slot.findByText("/usr/local/bin/agy")).toBeTruthy();
  expect(slot.getByText("Signed in")).toBeTruthy();
  expect(slot.getByText(/Node 24\.22\.1/)).toBeTruthy();
  expect(slot.getByText(/node:sqlite 3\.53\.4/)).toBeTruthy();

  fireEvent.change(input, { target: { value: "/opt/google/agy" } });
  fireEvent.click(slot.getByRole("button", { name: "Save path" }));
  await waitFor(() =>
    expect(slot.rpcCalls).toContainEqual({
      method: "setPath",
      input: { path: "/opt/google/agy" },
    }),
  );

  fireEvent.click(slot.getByRole("button", { name: "Redetect" }));
  await waitFor(() =>
    expect(slot.rpcCalls).toContainEqual({ method: "redetect", input: {} }),
  );

  fireEvent.click(slot.getByRole("button", { name: "Repair hooks" }));
  expect(await slot.findByText("Hook action: repaired")).toBeTruthy();
});

it("surfaces an alert cleanly when the Antigravity diagnostic RPC is unavailable", async () => {
  const app = await loadPluginApp(() => import("./app"));
  const slot = renderSlot(
    app.settingsSections[0]!,
    {},
    {
      rpc: {
        status: () => {
          throw new Error("RPC method status is not available");
        },
      },
    },
  );

  const alert = await slot.findByRole("alert");
  expect(alert.textContent).toContain("RPC method status is not available");
});
