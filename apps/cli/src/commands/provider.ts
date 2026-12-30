import { outputJson } from "../command-result.js";
import { Command } from "commander";
import { collectDeclaredSessionOptions, type AvailableModel } from "@bb/domain";
import type {
  SessionImportCommitFailure,
  SessionImportCommitSuccess,
  SessionImportListEntry,
  SessionImportProviderSummary,
  SessionImportSelection,
  SystemExecutionOptionsModelLoadError,
  SystemProviderInfo,
} from "@bb/server-contract";
import { action } from "../action.js";
import { createCliBbSdk } from "../client.js";
import { columnWidths, printBorderlessTable } from "../table.js";
import {
  resolveMachineEnvironmentRouting,
  resolveMachineHostId,
  resolveMachineTargetOption,
} from "./machine.js";

const SESSION_IMPORT_CLI_BATCH_SIZE = 5;

interface ProviderImportMachineOptions {
  host?: string;
  json?: boolean;
  machine?: string;
}

interface ProviderImportSessionsOptions extends ProviderImportMachineOptions {
  cursor?: string;
  source?: string;
}

interface ProviderImportRunOptions extends ProviderImportMachineOptions {
  all?: boolean;
  session: string[];
  source?: string;
}

interface ProviderListCommandOptions {
  environment?: string;
  host?: string;
  json?: boolean;
  all?: boolean;
  machine?: string;
}

interface ProviderModelsCommandOptions {
  environment?: string;
  host?: string;
  json?: boolean;
  machine?: string;
  project?: string;
  selectedModel?: string;
}

interface MergeAvailableModelsArgs {
  models: AvailableModel[];
  selectedOnlyModels: AvailableModel[];
  selectedModel?: string;
}

function addProviderRoutingOptions(command: Command): Command {
  return command
    .option("--machine <id-or-name>", "Machine whose providers should be used")
    .option("--host <id-or-name>", "Alias for --machine")
    .option(
      "--environment <id>",
      "Environment whose machine providers should be used",
    );
}

export function registerProviderCommands(
  program: Command,
  getUrl: () => string,
): void {
  const provider = program
    .command("provider")
    .description("Manage providers and inspect their models");

  addProviderRoutingOptions(provider.command("list"))
    .description("List available providers")
    .option(
      "--all",
      "Include disabled providers and providers whose plugins are disabled",
    )
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (opts: ProviderListCommandOptions) => {
        const serverUrl = getUrl();
        const sdk = createCliBbSdk(serverUrl);
        if (opts.all) {
          if (opts.machine || opts.host || opts.environment)
            throw new Error(
              "--all shows the global provider catalog; omit --machine, --host and --environment.",
            );
          const catalog = await sdk.providers.catalog();
          if (outputJson(opts, catalog)) return;
          const rows = catalog.map((entry) => [
            entry.id,
            entry.displayName,
            !entry.pluginEnabled
              ? "Plugin disabled"
              : !entry.enabled
                ? "Disabled"
                : entry.available
                  ? "Enabled"
                  : "Unavailable",
          ]);
          printBorderlessTable(
            {
              head: ["ID", "Name", "Status"],
              colWidths: columnWidths(rows, [4, 4, 6]),
            },
            rows,
          );
          return;
        }
        const providers = await sdk.providers.list(
          await resolveMachineEnvironmentRouting(opts, serverUrl),
        );
        if (outputJson(opts, providers)) return;
        if (providers.length === 0) {
          console.log("No providers available");
          return;
        }
        printProviderTable(providers);
      }),
    );

  for (const enabled of [true, false]) {
    provider
      .command(`${enabled ? "enable" : "disable"} <providerId>`)
      .description(
        enabled
          ? "Enable a provider and its supplying plugin if needed"
          : "Disable a provider without uninstalling its CLI or disabling its plugin",
      )
      .option("--json", "Print machine-readable JSON output")
      .action(
        action(async (providerId: string, opts: { json?: boolean }) => {
          const catalog = await createCliBbSdk(getUrl()).providers.setEnabled({
            providerId,
            enabled,
          });
          if (outputJson(opts, catalog)) return;
          console.log(`${providerId} ${enabled ? "enabled" : "disabled"}`);
        }),
      );
  }

  addProviderRoutingOptions(provider.command("models [providerId]"))
    .description("List available models for a provider")
    .option(
      "--project <id>",
      "Project whose checkout the provider reads its models and options from; without --machine, uses the machine new threads in the project default to",
    )
    .option("--json", "Print machine-readable JSON output")
    .option("--selected-model <model>", "Discover reasoning for this model")
    .action(
      action(
        async (
          providerId: string | undefined,
          opts: ProviderModelsCommandOptions,
        ) => {
          if (opts.project !== undefined && opts.environment !== undefined) {
            throw new Error(
              "Cannot combine --project with --environment; the environment already selects its folder.",
            );
          }
          const serverUrl = getUrl();
          const sdk = createCliBbSdk(serverUrl);
          const routing = await resolveMachineEnvironmentRouting(
            opts,
            serverUrl,
          );
          const executionOptions = await sdk.providers.models({
            ...(routing.environmentId !== undefined ||
            opts.project === undefined
              ? routing
              : { ...routing, projectId: opts.project }),
            ...(providerId ? { providerId } : {}),
            ...(opts.selectedModel
              ? { selectedModel: opts.selectedModel }
              : {}),
          });
          const models = mergeAvailableModels({
            models: executionOptions.models,
            selectedOnlyModels: executionOptions.selectedOnlyModels,
            selectedModel: opts.selectedModel,
          });
          printModelLoadError(executionOptions.modelLoadError);
          if (outputJson(opts, models)) return;
          if (models.length === 0) {
            console.log("No models available");
            return;
          }
          printModelTable(models, providerId);
        },
      ),
    );

  registerProviderImportCommands(provider, getUrl);
}

function addImportMachineOptions(command: Command): Command {
  return command
    .option(
      "--machine <id-or-name>",
      "Machine whose local agent conversations to inspect",
    )
    .option("--host <id-or-name>", "Alias for --machine");
}

function collectOptionValue(value: string, previous: string[]): string[] {
  return [...previous, value];
}

async function resolveImportHostId(
  opts: { host?: string; machine?: string },
  serverUrl: string,
  sdk: ReturnType<typeof createCliBbSdk>,
): Promise<string> {
  const machineTarget = resolveMachineTargetOption(opts);
  if (machineTarget !== undefined) {
    return resolveMachineHostId({ serverUrl, target: machineTarget });
  }
  const overview = await sdk.experimental_sessionImport.providers({});
  if (overview.hostId === null) {
    throw new Error("No connected machine available for session import.");
  }
  return overview.hostId;
}

function registerProviderImportCommands(
  provider: Command,
  getUrl: () => string,
): void {
  const importCmd = provider
    .command("import")
    .description("Import local conversations from native agent histories");

  addImportMachineOptions(importCmd.command("providers"))
    .description("List providers that support local conversation import")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (opts: ProviderImportMachineOptions) => {
        const serverUrl = getUrl();
        const sdk = createCliBbSdk(serverUrl);
        const machineTarget = resolveMachineTargetOption(opts);
        const hostId =
          machineTarget !== undefined
            ? await resolveMachineHostId({ serverUrl, target: machineTarget })
            : undefined;
        const result = await sdk.experimental_sessionImport.providers(
          hostId !== undefined ? { hostId } : {},
        );
        if (outputJson(opts, result)) return;
        if (result.hostName !== null || result.hostId !== null) {
          console.log(`Machine: ${result.hostName ?? result.hostId}`);
        }
        if (result.providers.length === 0) {
          console.log("No providers with local session import available");
          return;
        }
        printImportProvidersTable(result.providers);
      }),
    );

  addImportMachineOptions(importCmd.command("sessions <providerId>"))
    .description("List importable local conversations for a provider")
    .option(
      "--source <sourceId>",
      "Native history source ID reported by provider import providers",
    )
    .option("--cursor <cursor>", "Pagination cursor from a previous page")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(
        async (providerId: string, opts: ProviderImportSessionsOptions) => {
          const serverUrl = getUrl();
          const sdk = createCliBbSdk(serverUrl);
          const hostId = await resolveImportHostId(opts, serverUrl, sdk);
          const result = await sdk.experimental_sessionImport.sessions({
            hostId,
            providerId,
            ...(opts.source !== undefined ? { sourceId: opts.source } : {}),
            ...(opts.cursor !== undefined ? { cursor: opts.cursor } : {}),
          });
          if (outputJson(opts, result)) return;
          if (!result.available) {
            console.log(`No local session history available for ${providerId}`);
            return;
          }
          if (result.sessions.length === 0) {
            console.log(`No conversations found for ${providerId}`);
            return;
          }
          printImportSessionsTable(result.sessions);
          if (result.nextCursor !== null) {
            console.log(`Next cursor: ${result.nextCursor}`);
          }
        },
      ),
    );

  addImportMachineOptions(importCmd.command("run <providerId>"))
    .description("Import selected or all local conversations for a provider")
    .option(
      "--source <sourceId>",
      "Native history source ID reported by provider import providers",
    )
    .option(
      "--session <sessionId>",
      "Native session ID to import (repeatable)",
      collectOptionValue,
      [],
    )
    .option(
      "--all",
      "Import every not-yet-imported conversation for this provider",
    )
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (providerId: string, opts: ProviderImportRunOptions) => {
        const requestedIds = [
          ...new Set(opts.session.map((id) => id.trim())),
        ].filter((id) => id.length > 0);
        if (opts.all && requestedIds.length > 0) {
          throw new Error("Cannot combine --all with --session.");
        }
        if (!opts.all && requestedIds.length === 0) {
          throw new Error(
            "Specify --session <id> or --all to choose conversations to import.",
          );
        }

        const serverUrl = getUrl();
        const sdk = createCliBbSdk(serverUrl);
        const hostId = await resolveImportHostId(opts, serverUrl, sdk);
        const wantedSet = new Set(requestedIds);
        const selectedById = new Map<string, SessionImportSelection>();
        const seenCursors = new Set<string>();
        let cursor: string | undefined;

        for (;;) {
          const page = await sdk.experimental_sessionImport.sessions({
            hostId,
            providerId,
            ...(opts.source !== undefined ? { sourceId: opts.source } : {}),
            ...(cursor !== undefined ? { cursor } : {}),
          });
          if (!page.available) {
            throw new Error(
              `No local session history available for ${providerId}.`,
            );
          }
          for (const entry of page.sessions) {
            const shouldSelect = opts.all
              ? !entry.imported
              : wantedSet.has(entry.sessionId);
            if (shouldSelect && !selectedById.has(entry.sessionId)) {
              selectedById.set(entry.sessionId, {
                sessionId: entry.sessionId,
                cwd: entry.cwd,
                title: entry.title,
                createdAt: entry.createdAt,
                updatedAt: entry.updatedAt,
              });
            }
          }
          if (!opts.all && selectedById.size === wantedSet.size) {
            break;
          }
          if (page.nextCursor === null || seenCursors.has(page.nextCursor)) {
            break;
          }
          seenCursors.add(page.nextCursor);
          cursor = page.nextCursor;
        }

        if (!opts.all) {
          const missing = requestedIds.filter((id) => !selectedById.has(id));
          if (missing.length > 0) {
            throw new Error(
              `Conversation(s) not found for ${providerId}: ${missing.join(", ")}`,
            );
          }
        }

        const selections = opts.all
          ? [...selectedById.values()]
          : requestedIds.map((id) => selectedById.get(id)!);

        const imported: SessionImportCommitSuccess[] = [];
        const failed: SessionImportCommitFailure[] = [];

        for (
          let index = 0;
          index < selections.length;
          index += SESSION_IMPORT_CLI_BATCH_SIZE
        ) {
          const batch = selections.slice(
            index,
            index + SESSION_IMPORT_CLI_BATCH_SIZE,
          );
          const result = await sdk.experimental_sessionImport.commit({
            hostId,
            providerId,
            ...(opts.source !== undefined ? { sourceId: opts.source } : {}),
            sessions: batch,
          });
          imported.push(...result.imported);
          failed.push(...result.failed);
        }

        const summary = { imported, failed };
        if (outputJson(opts, summary)) return;
        if (selections.length === 0) {
          console.log(
            `All conversations for ${providerId} are already imported.`,
          );
          return;
        }
        if (imported.length === 0 && failed.length > 0) {
          throw new Error(
            failed
              .map((entry) => `${entry.sessionId}: ${entry.error}`)
              .join("; "),
          );
        }
        const newlyImported = imported.filter(
          (entry) => !entry.alreadyImported,
        ).length;
        const alreadyImported = imported.length - newlyImported;
        console.log(
          `Imported ${newlyImported} conversation${newlyImported === 1 ? "" : "s"}${alreadyImported > 0 ? ` (${alreadyImported} already imported)` : ""}`,
        );
        printImportResultTable(imported);
        for (const failure of failed) {
          console.error(`Failed ${failure.sessionId}: ${failure.error}`);
        }
      }),
    );

  importCmd
    .command("sync <threadId>")
    .description(
      "Incrementally sync new messages from the native agent session into an existing aina thread",
    )
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (threadId: string, opts: { json?: boolean }) => {
        const sdk = createCliBbSdk(getUrl());
        const result = await sdk.experimental_sessionImport.sync({ threadId });
        if (outputJson(opts, result)) return;
        if (result.upToDate) {
          console.log(`Thread ${result.threadId} is already up to date.`);
          return;
        }
        const parts: string[] = [];
        if (result.addedTurns > 0) {
          parts.push(
            `${result.addedTurns} new turn${result.addedTurns === 1 ? "" : "s"}`,
          );
        }
        if (result.addedItems > 0 && result.addedTurns === 0) {
          parts.push(
            `${result.addedItems} new item${result.addedItems === 1 ? "" : "s"}`,
          );
        }
        const summary =
          parts.length > 0 ? parts.join(", ") : "updated metadata";
        console.log(`Synced ${result.threadId}: ${summary}.`);
      }),
    );
}

function printImportProvidersTable(
  providers: readonly SessionImportProviderSummary[],
): void {
  const rows = providers.map((entry) => [
    entry.providerId,
    entry.displayName,
    entry.sources.length === 0
      ? "-"
      : entry.sources
          .map((source) => `${source.id}: ${source.path}`)
          .join(", "),
  ]);
  printBorderlessTable(
    {
      head: ["Provider", "Name", "Sources"],
      colWidths: columnWidths(rows, [8, 4, 7]),
      trimTrailingWhitespace: true,
    },
    rows,
  );
}

function printImportSessionsTable(
  sessions: readonly SessionImportListEntry[],
): void {
  const rows = sessions.map((entry) => [
    entry.sessionId,
    entry.title ?? "(untitled)",
    entry.cwd,
    entry.imported ? `imported (${entry.importedThreadId ?? "-"})` : "new",
    entry.updatedAt ?? "-",
  ]);
  printBorderlessTable(
    {
      head: ["Session", "Title", "Folder", "Status", "Updated"],
      colWidths: columnWidths(rows, [7, 5, 6, 6, 7]),
      trimTrailingWhitespace: true,
    },
    rows,
  );
}

function printImportResultTable(
  imported: readonly SessionImportCommitSuccess[],
): void {
  const rows = imported.map((entry) => [
    entry.sessionId,
    entry.threadId,
    entry.projectId,
    entry.alreadyImported ? "already imported" : "imported",
  ]);
  printBorderlessTable(
    {
      head: ["Session", "Thread", "Project", "Status"],
      colWidths: columnWidths(rows, [7, 6, 7, 6]),
      trimTrailingWhitespace: true,
    },
    rows,
  );
}

function mergeAvailableModels(
  args: MergeAvailableModelsArgs,
): AvailableModel[] {
  const promoted = args.selectedOnlyModels.filter(
    (model) => model.model === args.selectedModel,
  );
  const remaining = args.selectedOnlyModels.filter(
    (model) => model.model !== args.selectedModel,
  );
  return [...promoted, ...args.models, ...remaining];
}

function printProviderTable(providers: SystemProviderInfo[]): void {
  const rows = providers.map((provider) => [provider.id, provider.displayName]);
  printBorderlessTable(
    {
      head: ["ID", "Name"],
      colWidths: columnWidths(rows, [4, 4]),
    },
    rows,
  );
}

function printModelLoadError(
  modelLoadError: SystemExecutionOptionsModelLoadError | null,
): void {
  if (modelLoadError === null) {
    return;
  }
  console.error(
    `Could not load models for ${modelLoadError.providerId} (${modelLoadError.code})`,
  );
  if (modelLoadError.detail !== null) {
    console.error(`  ${modelLoadError.detail}`);
  }
}

function printModelTable(models: AvailableModel[], providerId?: string): void {
  if (providerId) {
    console.log(`Models for ${providerId}:`);
  }

  const listsServiceTiers = models.some(
    (model) => model.supportedServiceTiers !== undefined,
  );
  const rows = models.map((model) => [
    model.model,
    model.displayName ?? model.model,
    model.isDefault ? "*" : "",
    ...(listsServiceTiers
      ? [
          model.supportedServiceTiers === undefined
            ? ""
            : model.supportedServiceTiers.length === 0
              ? "-"
              : model.supportedServiceTiers.map((tier) => tier.id).join(", "),
        ]
      : []),
  ]);
  printBorderlessTable(
    {
      head: [
        "Model",
        "Name",
        "Default",
        ...(listsServiceTiers ? ["Service tiers"] : []),
      ],
      colWidths: columnWidths(
        rows,
        listsServiceTiers ? [5, 4, 7, 13] : [5, 4, 7],
      ),
      trimTrailingWhitespace: true,
    },
    rows,
  );
  for (const line of formatDeclaredSessionOptions(models)) {
    console.log(line);
  }
}

export function formatDeclaredSessionOptions(
  models: readonly AvailableModel[],
): string[] {
  const options = collectDeclaredSessionOptions(models);
  if (options.length === 0) {
    return [];
  }
  return [
    "",
    "Options (set with bb thread spawn --option <id>=<value>):",
    ...options.map((option) =>
      option.type === "boolean"
        ? `  ${option.id} (${option.label}): true | false, default ${String(option.value)}`
        : `  ${option.id} (${option.label}): ${option.values
            .map((value) => value.id)
            .join(" | ")}, default ${option.value}`,
    ),
  ];
}
