// @vitest-environment jsdom
import { createDeferredPromise } from "@bb/test-helpers";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { pluginLocalesQueryKey } from "@/hooks/queries/query-keys";
import { useResolvedLocale } from "@/hooks/useAppLocale";
import {
  localizePluginDisplayName,
  resetPluginLocalesForTest,
  usePluginLocalesMap,
  usePluginLocalesSync,
} from "./plugin-locales";

vi.mock("@/hooks/useAppLocale", () => ({ useResolvedLocale: vi.fn() }));

function PluginName() {
  return (
    <span>
      {localizePluginDisplayName(
        "automation",
        "Automation",
        usePluginLocalesMap(),
      )}
    </span>
  );
}

function Sync() {
  usePluginLocalesSync();
  return null;
}

function catalog(name: string) {
  return { automation: { manifest: { name } } };
}

const twKey = pluginLocalesQueryKey("zh-TW");

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: 1, retryDelay: 0, gcTime: Infinity } },
  });
  client.setQueryData(pluginLocalesQueryKey("zh-CN"), catalog("自动化"));
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  vi.mocked(useResolvedLocale).mockReturnValue("zh-CN");
  const app = () => (
    <QueryClientProvider client={client}>
      <Sync />
      <PluginName />
    </QueryClientProvider>
  );
  const view = render(app());
  function expectName(name: string) {
    expect(view.container.textContent).toBe(name);
    expect(localizePluginDisplayName("automation", "Automation")).toBe(name);
  }
  expectName("自动化");
  function switchTo(locale: ReturnType<typeof useResolvedLocale>) {
    vi.mocked(useResolvedLocale).mockReturnValue(locale);
    view.rerender(app());
  }
  return { client, fetch, expectName, switchTo };
}

afterEach(() => {
  cleanup();
  resetPluginLocalesForTest();
  vi.unstubAllGlobals();
});

it("falls back to English while an uncached locale loads and after retries fail, then recovers", async () => {
  const { client, fetch, expectName, switchTo } = setup();
  const pending = createDeferredPromise<Response>();
  fetch
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new TypeError("Failed to fetch"));
  switchTo("zh-TW");
  expectName("Automation");
  pending.reject(new TypeError("Failed to fetch"));
  await waitFor(() =>
    expect(client.getQueryState(twKey)?.status).toBe("error"),
  );
  expect(fetch).toHaveBeenCalledTimes(2);
  expectName("Automation");
  fetch.mockResolvedValueOnce(
    Response.json({ locale: "zh-TW", plugins: catalog("自動化") }),
  );
  await act(() => client.refetchQueries({ queryKey: twKey }));
  await waitFor(() => expectName("自動化"));
});

it("uses the cached target language immediately and clears translations for English", () => {
  const { client, fetch, expectName, switchTo } = setup();
  client.setQueryData(twKey, catalog("自動化"));
  switchTo("zh-TW");
  expectName("自動化");
  switchTo("en");
  expectName("Automation");
  expect(fetch).not.toHaveBeenCalled();
});

it("ignores a late response after switching back to Simplified Chinese", async () => {
  const { fetch, expectName, switchTo } = setup();
  const pending = createDeferredPromise<Response>();
  fetch.mockReturnValueOnce(pending.promise);
  switchTo("zh-TW");
  expect(fetch).toHaveBeenCalledOnce();
  expectName("Automation");
  switchTo("zh-CN");
  expectName("自动化");
  await act(async () => {
    pending.resolve(
      Response.json({ locale: "zh-TW", plugins: catalog("自動化") }),
    );
    await pending.promise;
  });
  expectName("自动化");
});

it("keeps the English fallback after HTTP 500 without retrying", async () => {
  const { client, fetch, expectName, switchTo } = setup();
  fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
  switchTo("zh-TW");
  await waitFor(() =>
    expect(client.getQueryState(twKey)?.status).toBe("success"),
  );
  expect(fetch).toHaveBeenCalledOnce();
  expectName("Automation");
});
