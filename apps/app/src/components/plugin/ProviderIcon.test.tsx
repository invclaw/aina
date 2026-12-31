// @vitest-environment jsdom

import { makeProviderInfo } from "@bb/test-helpers/domain-fixtures";
import { useState } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getDefaultStore } from "jotai";
import { Icon } from "@bb/shared-ui/icon";
import {
  MonochromeProviderIconScope,
  providerIconColorAtom,
} from "@/lib/provider-icon-color-preference";
import { collectPluginAppRegistrations } from "@get-bb/plugin-sdk/internal/plugin-app-collector";
import type { PluginAppBuilder } from "@get-bb/plugin-sdk/app";
import {
  removePluginSlotRegistrations,
  resetPluginSlotStoreForTest,
  setPluginSlotRegistrations,
} from "@/lib/plugin-slots";
import { pluginSdkAppImplementation } from "@/lib/plugin-sdk-app-impl";
import { EnvironmentProviderIcon } from "./EnvironmentProviderIcon";

const ProviderIcon = pluginSdkAppImplementation.experimental_ProviderIcon;

function register(setup: (app: PluginAppBuilder) => void) {
  act(() =>
    setPluginSlotRegistrations(
      "acme",
      collectPluginAppRegistrations({ __bbPluginApp: true, setup }),
    ),
  );
}

afterEach(() => {
  cleanup();
  resetPluginSlotStoreForTest();
  getDefaultStore().set(providerIconColorAtom, "color");
  window.localStorage.clear();
  vi.restoreAllMocks();
});

it("resolves slot, asset, registered glyph and fallback in order", () => {
  const view = render(
    <ProviderIcon
      providerKind="agent"
      provider={{
        id: "acme",
        logoUrl: "/mark.svg",
        icon: { glyph: "acme/mark" },
      }}
      fallback="Check"
      className="size-4"
      aria-label="Acme"
    />,
  );
  expect(view.getByRole("img", { name: "Acme" }).className).toContain("size-4");
  expect(
    view.container.querySelector('[data-provider-logo="/mark.svg"]'),
  ).not.toBeNull();
  register((app) => {
    app.experimental_icons.register({
      name: "acme/mark",
      component: () => <svg data-mark="glyph" />,
    });
    app.slots.experimental_providerIcon({
      providerKind: "agent",
      providerId: "acme",
      icon: () => <Icon name="acme/mark" />,
    });
  });
  expect(view.container.querySelector('[data-mark="glyph"]')).not.toBeNull();
  expect(view.container.querySelector("[data-provider-logo]")).toBeNull();
  register((app) => {
    app.experimental_icons.register({
      name: "acme/mark",
      component: () => <svg data-mark="glyph" />,
    });
  });
  expect(view.container.querySelector("[data-provider-logo]")).not.toBeNull();
  view.rerender(
    <ProviderIcon
      providerKind="agent"
      provider={{ id: "acme", icon: { glyph: "acme/mark" } }}
      fallback="Check"
    />,
  );
  expect(view.container.querySelector('[data-mark="glyph"]')).not.toBeNull();
  act(() => removePluginSlotRegistrations("acme"));
  expect(view.container.querySelector('[data-icon="Check"]')).not.toBeNull();
});

it("renders the caller's fallback glyph when the provider declares none", () => {
  const view = render(
    <ProviderIcon
      providerKind="environment"
      provider={{ id: "personal" }}
      fallback="Folder"
    />,
  );
  expect(view.container.querySelector('[data-icon="Folder"]')).not.toBeNull();
  expect(view.container.querySelector('[data-icon="Code"]')).toBeNull();
  register((app) =>
    app.slots.experimental_providerIcon({
      providerKind: "environment",
      providerId: "personal",
      icon: () => <svg data-override="personal" />,
    }),
  );
  expect(
    view.container.querySelector('[data-override="personal"]'),
  ).not.toBeNull();
  expect(view.container.querySelector('[data-icon="Folder"]')).toBeNull();
  act(() => resetPluginSlotStoreForTest());
  expect(view.container.querySelector('[data-icon="Folder"]')).not.toBeNull();
  expect(view.container.querySelector("[data-override]")).toBeNull();
});

it("resolves environment provider overrides through EnvironmentProviderIcon", () => {
  register((app) =>
    app.slots.experimental_providerIcon({
      providerKind: "environment",
      providerId: "git-worktree",
      icon: () => <svg data-override="git-worktree" />,
    }),
  );
  const view = render(
    <EnvironmentProviderIcon
      provider={{
        machineProviderId: null,
        id: "git-worktree",
        pluginId: "environment-git-worktree",
        acceptsEmptyInputs: true,
        machineAvailability: {},
        availability: null,
        displayName: "Worktree",
        description: "Prepare a workspace for this thread.",
        icon: "Folder",
        logoUrl: null,
        requires: {
          projectCheckout: true,
          gitCheckout: true,
          gitRemote: false,
          projectless: false,
        },
        inputs: null,
      }}
    />,
  );
  expect(
    view.container.querySelector('[data-override="git-worktree"]'),
  ).not.toBeNull();
});

it("remounts the same provider component on reload and restores fallback on unload", () => {
  let mounts = 0;
  function Mark() {
    const [generation] = useState(() => ++mounts);
    return <svg data-generation={generation} />;
  }
  const setup = (app: PluginAppBuilder) =>
    app.slots.experimental_providerIcon({
      providerKind: "agent",
      providerId: "env",
      icon: Mark,
    });
  const view = render(
    <ProviderIcon providerKind="agent" provider={{ id: "env" }} />,
  );
  expect(view.container.querySelector('[data-icon="Code"]')).not.toBeNull();
  register(setup);
  expect(view.container.querySelector('[data-generation="1"]')).not.toBeNull();
  register(setup);
  expect(view.container.querySelector('[data-generation="2"]')).not.toBeNull();
  act(() => removePluginSlotRegistrations("acme"));
  expect(view.container.querySelector('[data-icon="Code"]')).not.toBeNull();
});

it("contains throwing overrides and recovers after reload", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const view = render(
    <ProviderIcon
      providerKind="agent"
      provider={{ id: "acme", logoUrl: "/mark.svg" }}
    />,
  );
  register((app) =>
    app.slots.experimental_providerIcon({
      providerKind: "agent",
      providerId: "acme",
      icon: () => {
        throw new Error("broken artwork");
      },
    }),
  );
  expect(view.container.querySelector("[data-provider-logo]")).not.toBeNull();
  register((app) =>
    app.slots.experimental_providerIcon({
      providerKind: "agent",
      providerId: "acme",
      icon: () => <svg data-recovered="" />,
    }),
  );
  expect(view.container.querySelector("[data-recovered]")).not.toBeNull();
});

it("breaks recursive provider overrides at their declared artwork", () => {
  register((app) =>
    app.slots.experimental_providerIcon({
      providerKind: "agent",
      providerId: "acme",
      icon: () => (
        <ProviderIcon
          providerKind="agent"
          provider={{ id: "acme", icon: { glyph: "Check" } }}
        />
      ),
    }),
  );
  const view = render(
    <ProviderIcon providerKind="agent" provider={{ id: "acme" }} />,
  );
  expect(view.container.querySelector('[data-icon="Check"]')).not.toBeNull();
});

it("escapes asset URLs and applies only valid theme tints", () => {
  const view = render(
    <ProviderIcon
      providerKind="agent"
      provider={{
        id: "acme",
        logoUrl: '/mark".svg',
        strings: { iconTint: { light: "#123456", dark: "#abcdef" } },
      }}
      aria-label="Acme"
    />,
  );
  const mask = view.container.querySelector<HTMLElement>(
    "[data-provider-logo]",
  );
  expect(mask?.style.maskImage).toContain('\\"');
  const icon = view.getByRole("img");
  expect(icon.className).toContain("bb-provider-tint");
  expect(icon.style.getPropertyValue("--bb-tint-light")).toBe("#123456");
  expect(icon.style.getPropertyValue("--bb-tint-dark")).toBe("#abcdef");
  expect(icon.dataset.providerIconColor).toBe("color");
  view.rerender(
    <ProviderIcon
      providerKind="agent"
      provider={{
        id: "acme",
        strings: { iconTint: { light: "url(evil)", dark: "red" } },
      }}
      aria-label="Acme"
    />,
  );
  expect(view.getByRole("img").className).not.toContain("bb-provider-tint");
  expect(view.getByRole("img").style.getPropertyValue("--bb-tint-light")).toBe(
    "",
  );
});

it("drops brand tints when provider icon color is set to monochrome", () => {
  const view = render(
    <ProviderIcon
      providerKind="agent"
      provider={{
        id: "claude-code",
        logoUrl: "/claude.svg",
        strings: { iconTint: { light: "#D97757", dark: "#D97757" } },
      }}
      aria-label="Claude Code"
    />,
  );
  expect(view.getByRole("img").className).toContain("bb-provider-tint");
  act(() => {
    getDefaultStore().set(providerIconColorAtom, "monochrome");
  });
  expect(view.getByRole("img").dataset.providerIconColor).toBe("monochrome");
  expect(view.getByRole("img").className).not.toContain("bb-provider-tint");
  expect(view.getByRole("img").style.getPropertyValue("--bb-tint-light")).toBe(
    "",
  );
  act(() => {
    getDefaultStore().set(providerIconColorAtom, "color");
  });
  expect(view.getByRole("img").dataset.providerIconColor).toBe("color");
  expect(view.getByRole("img").className).toContain("bb-provider-tint");
});

it("lets a monochrome scope override color mode without affecting siblings", () => {
  const view = render(
    <div>
      <MonochromeProviderIconScope>
        <ProviderIcon
          providerKind="agent"
          provider={{
            id: "claude-code",
            logoUrl: "/claude.svg",
            strings: { iconTint: { light: "#D97757", dark: "#D97757" } },
          }}
          aria-label="Scoped Claude"
        />
      </MonochromeProviderIconScope>
      <ProviderIcon
        providerKind="agent"
        provider={{
          id: "claude-code",
          logoUrl: "/claude.svg",
          strings: { iconTint: { light: "#D97757", dark: "#D97757" } },
        }}
        aria-label="Global Claude"
      />
    </div>,
  );
  const scoped = view.getByRole("img", { name: "Scoped Claude" });
  const global = view.getByRole("img", { name: "Global Claude" });
  expect(scoped.dataset.providerIconColor).toBe("monochrome");
  expect(scoped.className).not.toContain("bb-provider-tint");
  expect(scoped.style.getPropertyValue("--bb-tint-light")).toBe("");
  expect(global.dataset.providerIconColor).toBe("color");
  expect(global.className).toContain("bb-provider-tint");
});

it("allows a provider override to render another kind with the same id", () => {
  register((app) => {
    app.slots.experimental_providerIcon({
      providerKind: "agent",
      providerId: "shared",
      icon: () => (
        <ProviderIcon providerKind="machine" provider={{ id: "shared" }} />
      ),
    });
    app.slots.experimental_providerIcon({
      providerKind: "machine",
      providerId: "shared",
      icon: () => <svg data-cross-kind="machine" />,
    });
  });
  const view = render(
    <ProviderIcon providerKind="agent" provider={{ id: "shared" }} />,
  );
  expect(
    view.container.querySelector('[data-cross-kind="machine"]'),
  ).not.toBeNull();
});

it("shows the profile badge only for agent icons with siblings", () => {
  const profiles = ["Codex · 工作", "Codex"].map((displayName, index) =>
    makeProviderInfo({
      id: String(index),
      displayName,
      logoUrl: "/codex.svg",
      pluginId: "provider-codex",
    }),
  );
  const view = render(
    <ProviderIcon
      providerKind="agent"
      provider={profiles[0]!}
      profileProviders={profiles}
    />,
  );
  expect(view.container.textContent).toBe("工");
  view.rerender(
    <ProviderIcon
      providerKind="agent"
      provider={profiles[1]!}
      profileProviders={profiles}
    />,
  );
  expect(view.container.textContent).toBe("");
  expect(
    view.container.querySelector('[data-provider-logo="/codex.svg"]'),
  ).not.toBeNull();
  view.rerender(
    <ProviderIcon
      providerKind="agent"
      provider={profiles[0]!}
      profileProviders={profiles.slice(0, 1)}
    />,
  );
  expect(view.container.textContent).toBe("");
  view.rerender(
    <ProviderIcon
      providerKind="machine"
      provider={profiles[0]!}
      profileProviders={profiles}
    />,
  );
  expect(view.container.textContent).toBe("");
});
