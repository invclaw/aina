import { describe, expect, it, vi } from "vitest";
import {
  createDesktopReleaseInfo,
  createDesktopUpdateFeedUrl,
  resolveDesktopUpdateSupport,
} from "../src/desktop-update-provider.js";

describe("desktop update feed url", () => {
  it("uses a distribution feed for version checks and updater downloads", () => {
    const release = createDesktopReleaseInfo(
      "latest",
      "https://github.com/example/fork/releases/download/fork-desktop-latest",
    );
    expect(release.updateReleaseBaseUrl).toBe(
      "https://github.com/example/fork/releases/download/fork-desktop-latest/",
    );
    expect(() =>
      createDesktopReleaseInfo("latest", "http://example.com/updates"),
    ).toThrow(/HTTPS/);
    expect(() =>
      createDesktopReleaseInfo(
        "latest",
        "https://example.com/updates?token=value",
      ),
    ).toThrow(/query/);
  });
  it("gives each platform its own feed file inside one release tag", () => {
    expect(createDesktopUpdateFeedUrl("macos")).toBe(
      "https://github.com/invclaw/aina/releases/download/fork-desktop-latest/desktop-version.json",
    );
    expect(createDesktopUpdateFeedUrl("linux")).toBe(
      "https://github.com/invclaw/aina/releases/download/fork-desktop-latest/desktop-version-linux.json",
    );
    expect(createDesktopUpdateFeedUrl("windows")).toBe(
      "https://github.com/invclaw/aina/releases/download/fork-desktop-latest/desktop-version-windows.json",
    );
  });
});

const APP_IMAGE_PATH = "/home/user/Apps/bb-0.37.0-x86_64.AppImage";
const alwaysReplaceable = () => true;
const neverReplaceable = () => false;

describe("desktop update support", () => {
  it("keeps manual Mac builds off both feeds without changing Windows", () => {
    vi.stubEnv("BB_DESKTOP_MANUAL_UPDATES", "1");
    try {
      const options = { canReplaceAppImage: neverReplaceable, env: {} };
      expect(
        resolveDesktopUpdateSupport({ ...options, platform: "macos" }),
      ).toEqual({
        autoUpdate: false,
        versionCheck: false,
      });
      expect(
        resolveDesktopUpdateSupport({ ...options, platform: "windows" }),
      ).toEqual({
        autoUpdate: true,
        versionCheck: true,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("enables both update paths on macOS", () => {
    expect(
      resolveDesktopUpdateSupport({
        canReplaceAppImage: neverReplaceable,
        env: {},
        platform: "macos",
      }),
    ).toEqual({ autoUpdate: true, versionCheck: true });
  });

  it("checks for and installs updates on Windows", () => {
    expect(
      resolveDesktopUpdateSupport({
        canReplaceAppImage: alwaysReplaceable,
        env: { APPIMAGE: APP_IMAGE_PATH },
        platform: "windows",
      }),
    ).toEqual({ autoUpdate: true, versionCheck: true });
  });

  it("installs updates on Linux only inside an AppImage", () => {
    expect(
      resolveDesktopUpdateSupport({
        canReplaceAppImage: alwaysReplaceable,
        env: { APPIMAGE: APP_IMAGE_PATH },
        platform: "linux",
      }),
    ).toEqual({ autoUpdate: true, versionCheck: true });
    expect(
      resolveDesktopUpdateSupport({
        canReplaceAppImage: alwaysReplaceable,
        env: {},
        platform: "linux",
      }),
    ).toEqual({ autoUpdate: false, versionCheck: true });
    expect(
      resolveDesktopUpdateSupport({
        canReplaceAppImage: alwaysReplaceable,
        env: { APPIMAGE: "  " },
        platform: "linux",
      }),
    ).toEqual({ autoUpdate: false, versionCheck: true });
  });

  it("refuses to install into an AppImage it cannot replace", () => {
    const checked: Array<string> = [];

    expect(
      resolveDesktopUpdateSupport({
        canReplaceAppImage: (path) => {
          checked.push(path);
          return false;
        },
        env: { APPIMAGE: APP_IMAGE_PATH },
        platform: "linux",
      }),
    ).toEqual({ autoUpdate: false, versionCheck: true });
    expect(checked).toEqual([APP_IMAGE_PATH]);
  });
});
