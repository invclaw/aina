// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render as renderView,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SystemProviderCatalogEntry } from "@bb/server-contract";
import type { ProviderInfo } from "@bb/domain";
import { defaultAppSettings } from "@bb/domain";
import { makeProviderInfo } from "@bb/test-helpers/domain-fixtures";
import {
  ProvidersSettingsSection,
  reorderProviderIds,
} from "./ProvidersSettingsSection";

const mocks = vi.hoisted(() => ({
  providers: [] as ProviderInfo[],
  catalog: [] as SystemProviderCatalogEntry[],
  setEnabled: vi.fn(),
  openSessionImportDialog: vi.fn(),
}));

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemProviders: () => ({ data: mocks.providers, isPending: false }),
}));

vi.mock("@/hooks/queries/system-settings-queries", () => ({
  useSystemProviderCatalog: () => ({ data: mocks.catalog, isPending: false }),
}));

vi.mock("@/lib/session-import-dialog-store", () => ({
  openSessionImportDialog: mocks.openSessionImportDialog,
}));

vi.mock("@/hooks/mutations/provider-mutations", () => ({
  useSetProviderEnabled: () => ({ mutate: mocks.setEnabled, isPending: false }),
}));

function render(ui: ReactElement) {
  return renderView(<MemoryRouter>{ui}</MemoryRouter>);
}

function openActions(name: string) {
  fireEvent.keyDown(
    screen.getByRole("button", { name: `Actions for ${name}` }),
    { key: "Enter" },
  );
}

function provider(id: string, displayName: string): ProviderInfo {
  return makeProviderInfo({
    id,
    displayName,
    logoUrl: null,
    capabilities: {
      supportsThreadArchive: false,
      supportsThreadRename: false,
      supportsServiceTier: false,
      supportsNativeUserQuestion: false,
      supportsFork: false,
      supportsSessionRewind: false,
      modelCatalogScope: "workspace",
      permissionModes: ["full"],
    },
  });
}

afterEach(() => {
  cleanup();
  mocks.catalog = [];
  mocks.setEnabled.mockClear();
  mocks.openSessionImportDialog.mockClear();
});

describe("ProvidersSettingsSection", () => {
  it("marks an unavailable provider and blocks it as the default", () => {
    mocks.providers = [
      provider("alpha", "Alpha"),
      { ...provider("beta", "Beta"), available: false },
    ];
    render(
      <ProvidersSettingsSection
        disabled={false}
        generalSettings={{ ...defaultAppSettings, defaultProviderId: "alpha" }}
        onGeneralSettingsChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Unavailable")).toBeTruthy();
    openActions("Beta");
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: "Default" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("shows each provider's finished turn display and stores only overrides", () => {
    mocks.providers = [
      {
        ...provider("claude-code", "Claude Code"),
        completedTurnDisplay: "flat",
      },
      provider("codex", "Codex"),
    ];
    const onChange = vi.fn();
    const generalSettings = {
      ...defaultAppSettings,
      providerCompletedTurnDisplay: { codex: "flat" as const },
    };
    render(
      <ProvidersSettingsSection
        disabled={false}
        generalSettings={generalSettings}
        onGeneralSettingsChange={onChange}
      />,
    );

    const claudeSwitch = screen.getByRole("switch", {
      name: "Collapse finished Claude Code turns",
    });
    const codexSwitch = screen.getByRole("switch", {
      name: "Collapse finished Codex turns",
    });
    const configuration = screen
      .getByRole("heading", { name: "Configuration" })
      .closest("section");
    if (configuration === null)
      throw new Error("Configuration section missing");
    expect(
      within(configuration).getByText("Collapse finished turns"),
    ).toBeTruthy();
    expect(
      within(configuration).getByRole("switch", {
        name: "Allow faster service tiers",
      }),
    ).toBeTruthy();
    expect(
      within(configuration).getByRole("switch", {
        name: "Collapse finished Codex turns",
      }),
    ).toBe(codexSwitch);
    expect(claudeSwitch.getAttribute("aria-checked")).toBe("false");
    expect(codexSwitch.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(claudeSwitch);
    expect(onChange).toHaveBeenLastCalledWith({
      providerCompletedTurnDisplay: {
        codex: "flat",
        "claude-code": "collapse",
      },
    });

    fireEvent.click(codexSwitch);
    expect(onChange).toHaveBeenLastCalledWith({
      providerCompletedTurnDisplay: {},
    });
  });

  it("hides a provider from the pickers and keeps it listed for restore", () => {
    mocks.providers = [provider("alpha", "Alpha"), provider("beta", "Beta")];
    const onChange = vi.fn();
    render(
      <ProvidersSettingsSection
        disabled={false}
        generalSettings={defaultAppSettings}
        onGeneralSettingsChange={onChange}
      />,
    );
    expect(screen.queryByText("Hidden")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Hide Beta" }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...defaultAppSettings,
      hiddenProviders: ["beta"],
    });
  });

  it("marks a hidden provider and restores it with one click", () => {
    mocks.providers = [provider("alpha", "Alpha"), provider("beta", "Beta")];
    const onChange = vi.fn();
    render(
      <ProvidersSettingsSection
        disabled={false}
        generalSettings={{
          ...defaultAppSettings,
          hiddenProviders: ["beta"],
        }}
        onGeneralSettingsChange={onChange}
      />,
    );
    expect(screen.getByText("Hidden")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show Beta" }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...defaultAppSettings,
      hiddenProviders: [],
    });
  });

  it("keeps a provider with a disabled plugin visible and enables it without navigating away", () => {
    mocks.providers = [provider("codex", "Codex")];
    mocks.catalog = [
      {
        id: "claude-code",
        displayName: "Claude Code",
        pluginId: "provider-claude-code",
        pluginName: "Claude Code provider",
        pluginEnabled: false,
        enabled: true,
        available: false,
        logoUrl: "/claude.svg",
        info: null,
      },
    ];
    const { container } = render(
      <ProvidersSettingsSection
        disabled={false}
        generalSettings={defaultAppSettings}
        onGeneralSettingsChange={vi.fn()}
      />,
    );
    const section = container.querySelector("section")!;
    expect(
      within(section)
        .getAllByText(/^(Codex|Claude Code)$/)
        .map((row) => row.textContent),
    ).toEqual(["Codex", "Claude Code"]);
    expect(
      screen.queryByRole("button", { name: "Reorder Claude Code" }),
    ).toBeNull();
    expect(
      section.querySelector('[data-provider-logo="/claude.svg"]'),
    ).not.toBeNull();
    openActions("Claude Code");
    fireEvent.click(screen.getByRole("menuitem", { name: "Enable" }));
    expect(mocks.setEnabled).toHaveBeenCalledWith({
      providerId: "claude-code",
      enabled: true,
    });
    openActions("Codex");
    fireEvent.click(screen.getByRole("menuitem", { name: "Disable" }));
    expect(mocks.setEnabled).toHaveBeenCalledWith({
      providerId: "codex",
      enabled: false,
    });
  });

  it("shows an Import button only on providers declaring supportsSessionImport", () => {
    mocks.providers = [
      {
        ...provider("alpha", "Alpha"),
        capabilities: {
          ...provider("alpha", "Alpha").capabilities,
          supportsSessionImport: true,
        },
      },
      provider("beta", "Beta"),
    ];

    render(
      <ProvidersSettingsSection
        disabled={false}
        generalSettings={defaultAppSettings}
        onGeneralSettingsChange={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("heading", { name: "Import conversations" }),
    ).toBeNull();

    const alphaImport = screen.getByRole("button", {
      name: "Import Alpha conversations",
    });
    expect(
      screen.queryByRole("button", { name: "Import Beta conversations" }),
    ).toBeNull();

    fireEvent.click(alphaImport);
    expect(mocks.openSessionImportDialog).toHaveBeenCalledWith({
      hostId: null,
      providerId: "alpha",
    });
  });

  it("builds the complete picker order after a drag", () => {
    expect(
      reorderProviderIds(["alpha", "beta", "gamma"], "gamma", "alpha"),
    ).toEqual(["gamma", "alpha", "beta"]);
    expect(
      reorderProviderIds(["alpha", "beta", "gamma"], "gamma", "gamma"),
    ).toBeNull();
  });
});
