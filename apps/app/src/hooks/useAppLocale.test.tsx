// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultAppSettings, type AppLocalePreference } from "@bb/domain";
import { systemConfigQueryKey } from "@/hooks/queries/query-keys";
import {
  LOCALE_STORAGE_KEY,
  getLocalePreference,
  getResolvedLocale,
  resetAppLocalePendingWriteForTest,
  setPreferredLocale,
  useAppLocaleSync,
  useUpdateAppLocale,
} from "./useAppLocale";

type MutateOptions = { onError?: (error: Error) => void } | undefined;

const mockState = vi.hoisted(() => ({
  serverLocale: undefined as AppLocalePreference | undefined,
  mutate:
    vi.fn<
      (patch: { locale: AppLocalePreference }, options?: MutateOptions) => void
    >(),
}));

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemConfig: () => ({
    data:
      mockState.serverLocale === undefined
        ? undefined
        : {
            generalSettings: {
              ...defaultAppSettings,
              locale: mockState.serverLocale,
            },
          },
  }),
}));

vi.mock("@/hooks/mutations/settings-mutations", () => ({
  useUpdateGeneralSettings: () => ({
    mutate: mockState.mutate,
  }),
}));

function Probe() {
  useAppLocaleSync();
  const updateLocale = useUpdateAppLocale();
  return (
    <div>
      <button type="button" onClick={() => updateLocale("zh-CN")}>
        Switch to Chinese
      </button>
      <button type="button" onClick={() => updateLocale("zh-TW")}>
        Switch to Traditional
      </button>
      <button type="button" onClick={() => updateLocale("en")}>
        Switch to English
      </button>
      <button type="button" onClick={() => updateLocale("system")}>
        Switch to System
      </button>
    </div>
  );
}

const originalLanguagesDescriptor = Object.getOwnPropertyDescriptor(
  window.navigator,
  "languages",
);

function setBrowserLanguages(languages: readonly string[]): void {
  Object.defineProperty(window.navigator, "languages", {
    configurable: true,
    value: languages,
  });
}

afterEach(() => {
  cleanup();
  mockState.serverLocale = undefined;
  mockState.mutate.mockReset();
  resetAppLocalePendingWriteForTest();
  if (originalLanguagesDescriptor !== undefined) {
    Object.defineProperty(
      window.navigator,
      "languages",
      originalLanguagesDescriptor,
    );
  }
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  setPreferredLocale("system");
});

describe("useAppLocale cold-load sync, multi-browser resolution, and rollback", () => {
  it("flushes a locale change made before system config resolves without clobbering it", () => {
    const queryClient = new QueryClient();
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Switch to Chinese" }));
    expect(getLocalePreference()).toBe("zh-CN");
    expect(mockState.mutate).not.toHaveBeenCalled();

    mockState.serverLocale = "system";
    act(() => {
      rerender(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });

    expect(getLocalePreference()).toBe("zh-CN");
    expect(mockState.mutate).toHaveBeenCalledTimes(1);
    expect(mockState.mutate).toHaveBeenCalledWith({ locale: "zh-CN" });

    act(() => {
      rerender(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    expect(getLocalePreference()).toBe("zh-CN");

    mockState.serverLocale = "zh-TW";
    act(() => {
      rerender(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    expect(getLocalePreference()).toBe("zh-TW");
  });

  it("resolves system preference independently per browser language and syncs explicit preferences", () => {
    const queryClient = new QueryClient();
    mockState.serverLocale = "system";

    setBrowserLanguages(["zh-CN", "en-US"]);
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>,
    );
    expect(getLocalePreference()).toBe("system");
    expect(getResolvedLocale()).toBe("zh-CN");

    setBrowserLanguages(["en-US"]);
    act(() => {
      window.dispatchEvent(new Event("languagechange"));
    });
    expect(getLocalePreference()).toBe("system");
    expect(getResolvedLocale()).toBe("en");

    mockState.serverLocale = "zh-TW";
    act(() => {
      rerender(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    expect(getLocalePreference()).toBe("zh-TW");
    expect(getResolvedLocale()).toBe("zh-TW");
  });

  it("ignores stale out-of-order failures during rapid toggles, rolls back latest save failure, and converges on reconnect", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(systemConfigQueryKey(), {
      generalSettings: { ...defaultAppSettings, locale: "en" },
    });
    mockState.serverLocale = "en";
    setPreferredLocale("en");

    const callbacks: Array<MutateOptions> = [];
    mockState.mutate.mockImplementation((_patch, options) => {
      callbacks.push(options);
    });

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Switch to Chinese" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Switch to Traditional" }),
    );
    expect(getLocalePreference()).toBe("zh-TW");
    expect(callbacks).toHaveLength(2);

    act(() => {
      callbacks[0]?.onError?.(new Error("HTTP 500 stale"));
    });
    expect(getLocalePreference()).toBe("zh-TW");

    act(() => {
      callbacks[1]?.onError?.(new Error("HTTP 500 latest"));
    });
    expect(getLocalePreference()).toBe("en");
    expect(getResolvedLocale()).toBe("en");

    mockState.serverLocale = "zh-CN";
    queryClient.setQueryData(systemConfigQueryKey(), {
      generalSettings: { ...defaultAppSettings, locale: "zh-CN" },
    });
    act(() => {
      rerender(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    expect(getLocalePreference()).toBe("zh-CN");
    expect(getResolvedLocale()).toBe("zh-CN");
  });
});
