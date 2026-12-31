// @vitest-environment jsdom

import { HttpError } from "./api";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { createRpcQueryHooks } from "@get-bb/plugin-sdk/internal/rpc-query-host";
import { MutationObserver, QueryObserver } from "@tanstack/react-query";
import { createElement } from "react";
import { getLocalePreference, setPreferredLocale } from "@/hooks/useAppLocale";
import { settleLazyModules } from "@/test/lazy-modules";
import { loadCoreLocaleBundle } from "./i18n/i18next";
import { act, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const toastMocks = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/components/ui/app-toast", () => ({ appToast: toastMocks }));

import {
  createAppQueryClient,
  installAppQueryClientBrowserEvents,
} from "./query-client";

describe("createAppQueryClient", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("updates an open failure toast when only the app language changes", async () => {
    const original = getLocalePreference();
    const client = createAppQueryClient();
    const { AppToastContent } = await vi.importActual<
      typeof import("@/components/ui/app-toast")
    >("@/components/ui/app-toast");
    await settleLazyModules(loadCoreLocaleBundle("zh-CN"));
    await settleLazyModules(loadCoreLocaleBundle("zh-TW"));
    try {
      expect(navigator.language).toMatch(/^en/u);
      setPreferredLocale("zh-CN");
      const mutation = new MutationObserver(client, {
        meta: { errorKey: "createProject" },
        mutationFn: () => Promise.reject(new TypeError("Failed to fetch")),
      });
      await expect(mutation.mutate()).rejects.toThrow("Failed to fetch");
      const [title, options] = toastMocks.error.mock.lastCall ?? [];
      const view = render(
        createElement(AppToastContent, {
          tone: "error",
          title,
          description: options.description,
        }),
      );
      expect(view.getByText("创建项目失败。")).toBeDefined();
      expect(view.getByText(/无法连接服务器/u)).toBeDefined();
      act(() => {
        setPreferredLocale("zh-TW");
      });
      expect(await view.findByText("建立專案失敗。")).toBeDefined();
      expect(view.getByText(/無法連上伺服器/u)).toBeDefined();
      act(() => {
        setPreferredLocale("en");
      });
      expect(await view.findByText("Failed to create project")).toBeDefined();
      view.unmount();
    } finally {
      client.clear();
      toastMocks.error.mockClear();
      setPreferredLocale(original);
    }
  });
  it("updates both parts of a lifecycle failure while the toast stays open", async () => {
    const original = getLocalePreference();
    const client = createAppQueryClient();
    const { AppToastContent } = await vi.importActual<
      typeof import("@/components/ui/app-toast")
    >("@/components/ui/app-toast");
    const body = {
      code: "environment_not_ready",
      message: "Environment unavailable",
      details: { environmentStatus: "creating", hasPath: false },
    };
    const error = new HttpError({
      body,
      code: body.code,
      message: body.message,
      status: 409,
    });
    await settleLazyModules(loadCoreLocaleBundle("zh-CN"));
    try {
      setPreferredLocale("en");
      const mutation = new MutationObserver(client, {
        meta: { errorKey: "send", lifecycleOperation: "send_message" },
        mutationFn: () => Promise.reject(error),
      });
      await expect(mutation.mutate()).rejects.toBe(error);
      const [title, options] = toastMocks.error.mock.lastCall ?? [];
      const view = render(
        createElement(AppToastContent, {
          tone: "error",
          title,
          description: options.description,
        }),
      );
      expect(view.getByText("Failed to send message")).toBeDefined();
      expect(view.getByText("Environment is still starting.")).toBeDefined();
      act(() => {
        setPreferredLocale("zh-CN");
      });
      expect(await view.findByText("发送消息失败")).toBeDefined();
      expect(view.getByText("环境仍在启动中。")).toBeDefined();
      view.unmount();
    } finally {
      client.clear();
      toastMocks.error.mockClear();
      setPreferredLocale(original);
    }
  });

  it("refetches active failed queries after a mobile history restore", async () => {
    const queryClient = createAppQueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
      showMutationErrorToasts: false,
    });
    queryClient.mount();

    const queryFn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("mobile page restore interrupted fetch"))
      .mockResolvedValueOnce("loaded");
    const observer = new QueryObserver(queryClient, {
      queryKey: ["mobile-restore"],
      queryFn,
      refetchOnWindowFocus: true,
      staleTime: 60_000,
    });
    const unsubscribe = observer.subscribe(() => {});

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().isError).toBe(true);
    });

    window.dispatchEvent(new Event("pageshow"));

    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
      expect(observer.getCurrentResult().data).toBe("loaded");
    });

    unsubscribe();
    queryClient.unmount();
    queryClient.clear();
  });

  it("cancels active query fetches before mobile page suspension can fail them", async () => {
    const queryClient = createAppQueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
      showMutationErrorToasts: false,
    });
    const lifecycleEvents = installAppQueryClientBrowserEvents(queryClient);
    queryClient.mount();

    const signals: AbortSignal[] = [];
    const resolveFetches: Array<(value: string) => void> = [];
    const queryFn = vi.fn(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise<string>((resolve, reject) => {
          signals.push(signal);
          resolveFetches.push(resolve);
          signal.addEventListener(
            "abort",
            () => {
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        }),
    );
    const observer = new QueryObserver(queryClient, {
      queryKey: ["mobile-suspend"],
      queryFn,
      refetchOnWindowFocus: true,
      staleTime: 60_000,
    });
    const unsubscribe = observer.subscribe(() => {});

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().fetchStatus).toBe("fetching");
    });

    window.dispatchEvent(new Event("pagehide"));

    await vi.waitFor(() => {
      expect(signals[0]?.aborted).toBe(true);
      expect(observer.getCurrentResult().isError).toBe(false);
      expect(observer.getCurrentResult().fetchStatus).toBe("idle");
    });

    window.dispatchEvent(new Event("pageshow"));

    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
    });

    resolveFetches[1]?.("loaded");

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toBe("loaded");
    });

    unsubscribe();
    lifecycleEvents.cleanup();
    queryClient.unmount();
    queryClient.clear();
  });

  it("keeps the default focus refetch when no gate is configured", async () => {
    const queryClient = createAppQueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
      showMutationErrorToasts: false,
    });
    queryClient.mount();

    const queryFn = vi.fn(() => Promise.resolve("data"));
    const observer = new QueryObserver(queryClient, {
      queryKey: ["focus-ungated"],
      queryFn,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toBe("data");
    });

    window.dispatchEvent(new Event("pageshow"));
    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
    });

    unsubscribe();
    queryClient.unmount();
    queryClient.clear();
  });

  it("skips the default focus refetch while the gate reports realtime coverage", async () => {
    let realtimeConnected = true;
    const queryClient = createAppQueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
      shouldRefetchOnWindowFocus: () => !realtimeConnected,
      showMutationErrorToasts: false,
    });
    queryClient.mount();

    const queryFn = vi.fn(() => Promise.resolve("data"));
    const observer = new QueryObserver(queryClient, {
      queryKey: ["focus-gated"],
      queryFn,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toBe("data");
    });
    expect(queryFn).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("pageshow"));
    await Promise.resolve();
    expect(queryFn).toHaveBeenCalledTimes(1);

    realtimeConnected = false;
    window.dispatchEvent(new Event("pageshow"));
    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
    });

    unsubscribe();
    queryClient.unmount();
    queryClient.clear();
  });

  it("keeps the default reconnect refetch when no gate is configured", async () => {
    const queryClient = createAppQueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
      showMutationErrorToasts: false,
    });
    queryClient.mount();

    const queryFn = vi.fn(() => Promise.resolve("data"));
    const observer = new QueryObserver(queryClient, {
      queryKey: ["reconnect-ungated"],
      queryFn,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toBe("data");
    });

    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
    });

    unsubscribe();
    queryClient.unmount();
    queryClient.clear();
  });

  it("skips the default reconnect refetch while the gate reports realtime coverage", async () => {
    let realtimeConnected = true;
    const queryClient = createAppQueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
      shouldRefetchOnWindowFocus: () => !realtimeConnected,
      showMutationErrorToasts: false,
    });
    queryClient.mount();

    const queryFn = vi.fn(() => Promise.resolve("data"));
    const observer = new QueryObserver(queryClient, {
      queryKey: ["reconnect-gated"],
      queryFn,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toBe("data");
    });
    expect(queryFn).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    await Promise.resolve();
    expect(queryFn).toHaveBeenCalledTimes(1);

    realtimeConnected = false;
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
    });

    unsubscribe();
    queryClient.unmount();
    queryClient.clear();
  });

  it("resumes a suspend-cancelled fetch that no focus refetch would restart", async () => {
    const queryClient = createAppQueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
      showMutationErrorToasts: false,
    });
    const lifecycleEvents = installAppQueryClientBrowserEvents(queryClient);
    queryClient.mount();

    const resolveFetches: Array<(value: string) => void> = [];
    const queryFn = vi.fn(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise<string>((resolve, reject) => {
          resolveFetches.push(resolve);
          signal.addEventListener(
            "abort",
            () => {
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        }),
    );
    const observer = new QueryObserver(queryClient, {
      queryKey: ["realtime-owned-first-load"],
      queryFn,
      refetchOnWindowFocus: false,
      staleTime: 60_000,
    });
    const unsubscribe = observer.subscribe(() => {});
    const settledFn = vi.fn(() => Promise.resolve("settled"));
    const settledObserver = new QueryObserver(queryClient, {
      queryKey: ["settled"],
      queryFn: settledFn,
      refetchOnWindowFocus: false,
      staleTime: 60_000,
    });
    const unsubscribeSettled = settledObserver.subscribe(() => {});

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().fetchStatus).toBe("fetching");
      expect(settledObserver.getCurrentResult().data).toBe("settled");
    });

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    await vi.waitFor(() => {
      expect(observer.getCurrentResult().fetchStatus).toBe("idle");
      expect(observer.getCurrentResult().data).toBeUndefined();
    });

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));

    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(2);
    });
    resolveFetches[1]?.("loaded");
    await vi.waitFor(() => {
      expect(observer.getCurrentResult().data).toBe("loaded");
    });
    window.dispatchEvent(new Event("focus"));
    await Promise.resolve();
    expect(queryFn).toHaveBeenCalledTimes(2);
    expect(settledFn).toHaveBeenCalledTimes(1);

    unsubscribe();
    unsubscribeSettled();
    lifecycleEvents.cleanup();
    queryClient.unmount();
    queryClient.clear();
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("leaves failed plugin RPC mutations to the plugin's own error handling", async () => {
    const queryClient = createAppQueryClient();
    const hooks = createRpcQueryHooks(() => ({
      pluginId: "demo",
      queryClient,
      subscribe: () => () => {},
      call: () => Promise.reject(new Error("pull request is not mergeable")),
    }));
    const contract = defineRpcContract({
      merge: { input: z.object({}), output: z.object({}) },
    });
    const probe = renderHook(() =>
      hooks.experimental_useRpcMutation({ contract, method: "merge" }),
    );

    await expect(probe.result.current.mutate({})).rejects.toThrow(
      "pull request is not mergeable",
    );
    expect(toastMocks.error).not.toHaveBeenCalled();

    await expect(
      new MutationObserver(queryClient, {
        mutationFn: () => Promise.reject(new Error("core request failed")),
      }).mutate(),
    ).rejects.toThrow("core request failed");
    expect(toastMocks.error).toHaveBeenCalledOnce();

    probe.unmount();
    queryClient.clear();
  });
});
