// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY } from "./hooks/useTheme";
import {
  APP_THEME_CSS_STORAGE_KEY,
  applyAppThemeCss,
  applyCachedAppThemeCss,
} from "./lib/themes";

const indexHtml = readFileSync(
  resolve(import.meta.dirname, "../index.html"),
  "utf8",
);

function extractInlineScripts(html: string): string[] {
  const scripts: string[] = [];
  const scriptRe = /<script(?![^>]*\btype="module")[^>]*>([\s\S]*?)<\/script>/g;
  for (const match of html.matchAll(scriptRe)) {
    scripts.push(match[1].replaceAll("%MODE%", "test"));
  }
  return scripts;
}

function installDocument(html: string): void {
  const withoutScripts = html.replace(/<script[\s\S]*?<\/script>/g, "");
  const inner = withoutScripts
    .replace(/^[\s\S]*?<html[^>]*>/, "")
    .replace(/<\/html>[\s\S]*$/, "");
  document.documentElement.innerHTML = inner;
  document.documentElement.className = "bb-app-shell-root";
}

function runInlineScripts(): void {
  for (const script of extractInlineScripts(indexHtml)) {
    new Function(script)();
  }
}

function stubPrefersDark(matches: boolean): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    matches: query === "(prefers-color-scheme: dark)" ? matches : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

describe("index.html pre-paint script", () => {
  beforeEach(() => {
    localStorage.clear();
    installDocument(indexHtml);
    stubPrefersDark(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.documentElement.className = "";
    document.documentElement.removeAttribute("data-provider-icon-color");
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  it("follows the system scheme when no preference is stored", () => {
    stubPrefersDark(true);

    runInlineScripts();

    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("keeps the light palette when the stored preference is light on a dark system", () => {
    stubPrefersDark(true);
    localStorage.setItem(THEME_STORAGE_KEY, "light");

    runInlineScripts();

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(
      document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
        ?.content,
    ).toBe("#ffffff");
  });

  it("injects the palette CSS cached by applyAppThemeCss as the last head style", () => {
    const css = ":root { --canvas: oklch(0.3 0.02 250); }";
    applyAppThemeCss(css);
    document.getElementById("bb-app-theme")?.remove();
    expect(localStorage.getItem(APP_THEME_CSS_STORAGE_KEY)).toBe(css);

    runInlineScripts();

    const style = document.getElementById("bb-app-theme");
    expect(style).toBeInstanceOf(HTMLStyleElement);
    expect(style?.textContent).toBe(css);
    expect(document.head.lastElementChild).toBe(style);
  });

  it("lets applyCachedAppThemeCss adopt the pre-paint element and keep it last", () => {
    const css = ".dark { --canvas: oklch(0.2 0.02 250); }";
    localStorage.setItem(APP_THEME_CSS_STORAGE_KEY, css);
    runInlineScripts();
    const devStyle = document.createElement("style");
    devStyle.setAttribute("data-vite-dev-id", "app.css");
    document.head.appendChild(devStyle);

    applyCachedAppThemeCss();

    const styles = document.querySelectorAll("#bb-app-theme");
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toBe(css);
    expect(document.head.lastElementChild).toBe(styles[0]);
  });

  it("restores the cached provider icon color mode pre-paint", () => {
    localStorage.setItem("bb.providerIconColor", "monochrome");

    runInlineScripts();

    expect(
      document.documentElement.getAttribute("data-provider-icon-color"),
    ).toBe("monochrome");
  });

  it.each([
    {
      device: "iPhone",
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1",
      platform: "iPhone",
      maxTouchPoints: 5,
      expected: "resizes-visual",
    },
    {
      device: "iPad with a desktop user agent",
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Safari/605.1.15",
      platform: "MacIntel",
      maxTouchPoints: 5,
      expected: "resizes-visual",
    },
    {
      device: "Android",
      userAgent:
        "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Mobile Safari/537.36",
      platform: "Linux armv8l",
      maxTouchPoints: 5,
      expected: "resizes-content",
    },
  ])(
    "uses $expected for the keyboard on $device",
    ({ userAgent, platform, maxTouchPoints, expected }) => {
      vi.stubGlobal("navigator", { userAgent, platform, maxTouchPoints });
      try {
        runInlineScripts();
      } finally {
        vi.unstubAllGlobals();
      }

      expect(
        document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
          ?.content,
      ).toBe(
        `width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=${expected}`,
      );
    },
  );
});
