// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { loadPluginApp } from "@get-bb/plugin-sdk/testing/app";
import { expect, it } from "vitest";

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
