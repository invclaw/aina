import { useCallback, useEffect, useState } from "react";
import {
  experimental_createPluginI18n,
  useRpc,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { antigravityRpcContract, type AgyDiagnostic } from "./src/rpc.js";

const antigravityI18n = experimental_createPluginI18n({
  en: {
    adapter: "Adapter",
    unavailable: "Unavailable",
    adapterFix: "Adapter fix",
  },
});

function capabilityLabel(
  diagnostic: AgyDiagnostic,
  key: keyof AgyDiagnostic["capabilities"],
): string {
  const capability = diagnostic.capabilities[key];
  return capability.available ? "Ready" : (capability.reason ?? "Unavailable");
}

export function AntigravitySettings() {
  const { t } = antigravityI18n.useI18n();
  const rpc = useRpc<typeof antigravityRpcContract>();
  const settings = useSettings();
  const [draftPath, setDraftPath] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<AgyDiagnostic | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const savedPath =
    typeof settings.values?.cliPath === "string" ? settings.values.cliPath : "";

  const run = useCallback(
    async (action: "status" | "redetect" | "repair" | "setPath") => {
      setBusy(action);
      setError(null);
      try {
        const result =
          action === "setPath"
            ? await rpc.call("setPath", {
                path: (draftPath ?? savedPath).trim() || null,
              })
            : await rpc.call(action, {});
        setDiagnostic(result);
        if (action === "setPath") setDraftPath(null);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        setBusy(null);
      }
    },
    [draftPath, rpc, savedPath],
  );

  useEffect(() => {
    let cancelled = false;
    void rpc
      .call("status", {})
      .then((result) => {
        if (!cancelled) setDiagnostic(result);
      })
      .catch((reason: unknown) => {
        if (!cancelled)
          setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [rpc]);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold">Antigravity</h2>
        <p className="text-sm text-muted-foreground">
          The same host probe powers Settings, the BB CLI, and the SDK.
        </p>
      </div>
      <label className="block space-y-1 text-sm">
        <span>AGY CLI path</span>
        <input
          value={draftPath ?? savedPath}
          onChange={(event) => setDraftPath(event.target.value)}
          placeholder="Leave empty to use agy on the host PATH"
          aria-label="Antigravity CLI path"
          className="pointer-coarse:text-editable! min-h-10 w-full rounded border px-3 text-sm"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="min-h-10 rounded border px-3"
          disabled={busy !== null}
          onClick={() => void run("setPath")}
        >
          Save path
        </button>
        <button
          type="button"
          className="min-h-10 rounded border px-3"
          disabled={busy !== null}
          onClick={() => void run("redetect")}
        >
          Redetect
        </button>
        <button
          type="button"
          className="min-h-10 rounded border px-3"
          disabled={busy !== null}
          onClick={() => void run("repair")}
        >
          Repair hooks
        </button>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {diagnostic ? (
        <div className="rounded-md border p-3 text-sm" aria-live="polite">
          <p className="font-medium">
            {diagnostic.statusMessage ?? diagnostic.status}
          </p>
          <dl className="mt-2 grid gap-1">
            <div>
              <dt className="inline font-medium">CLI path </dt>
              <dd className="inline break-all">
                {diagnostic.executablePath ?? "Unavailable"}
              </dd>
            </div>
            <div>
              <dt className="inline font-medium">Version </dt>
              <dd className="inline">
                {diagnostic.installedVersion ?? "Unavailable"}
              </dd>
            </div>
            <div>
              <dt className="inline font-medium">{t("adapter")} </dt>
              <dd className="inline break-all">
                {diagnostic.adapter.available
                  ? [
                      diagnostic.adapter.version ?? "bundled",
                      diagnostic.adapter.runtime?.kind === "electron"
                        ? `Electron ${diagnostic.adapter.runtime.electronVersion ?? "unknown"} (Node ${diagnostic.adapter.runtime.nodeVersion})`
                        : diagnostic.adapter.runtime
                          ? `Node ${diagnostic.adapter.runtime.nodeVersion}`
                          : null,
                      diagnostic.adapter.runtime
                        ? `node:sqlite ${
                            diagnostic.adapter.runtime.sqlite.available
                              ? (diagnostic.adapter.runtime.sqlite.version ??
                                "available")
                              : "unavailable"
                          }`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : (diagnostic.adapter.reason ?? t("unavailable"))}
              </dd>
            </div>
            {!diagnostic.adapter.available && diagnostic.adapter.fix ? (
              <div>
                <dt className="inline font-medium">{t("adapterFix")} </dt>
                <dd className="inline">{diagnostic.adapter.fix}</dd>
              </div>
            ) : null}
            <div>
              <dt className="inline font-medium">Sign-in </dt>
              <dd className="inline">
                {diagnostic.modelsProbe === null
                  ? "Unknown"
                  : diagnostic.modelsProbe.authenticated
                    ? "Signed in"
                    : "Required"}
              </dd>
            </div>
            <div>
              <dt className="inline font-medium">Permissions </dt>
              <dd className="inline">Full access</dd>
            </div>
          </dl>
          <ul className="mt-2 space-y-1">
            {(
              Object.keys(diagnostic.capabilities) as Array<
                keyof AgyDiagnostic["capabilities"]
              >
            ).map((key) => (
              <li key={key}>
                <span className="font-medium">{key}</span>{" "}
                {capabilityLabel(diagnostic, key)}
              </li>
            ))}
          </ul>
          {diagnostic.hookProbe?.repair ? (
            <p className="mt-2 text-muted-foreground">
              Hook action: {diagnostic.hookProbe.repair}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
