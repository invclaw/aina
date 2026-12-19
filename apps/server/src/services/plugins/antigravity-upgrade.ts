import {
  getLastStoredTurnRequestEvent,
  getIdentityHost,
  getStoredProviderSession,
  listAntigravityThreads,
  saveAntigravityUpgrades,
  claimPluginSuccession,
  getDisabledProviderIds,
  getPluginSettingsValues,
  setDisabledProviderIds,
  setPluginSettingsValues,
  type DbConnection,
  type DbTransaction,
} from "@bb/db";
import { antigravityMigration as migration } from "bb-plugin-bb--provider-antigravity/migration";
import { z } from "zod";
import { savedAgents, encodeSavedAgents } from "./plugin-succession.js";

export const ANTIGRAVITY_PLUGIN = migration.pluginId;
const legacyAgent = z.object({
  id: z.literal("agy"),
  command: z.string(),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
});

function adoptManualLaunch(db: DbTransaction, source: string) {
  const encoded = getPluginSettingsValues(db, source, [
    "customAgents",
  ]).customAgents;
  if (!encoded) return;
  const entries = savedAgents(encoded);
  if (!entries) return;
  const matches = entries.flatMap((entry, index) => {
    const result = legacyAgent.safeParse(entry);
    if (!result.success) return [];
    const { command, args, env } = result.data;
    const bundled = /(?:^|[/\\])bb-agy$/.test(command) && args.length === 0;
    const manual =
      /(?:^|[/\\])bun(?:\.exe)?$/.test(command) &&
      args.length === 1 &&
      /(?:^|[/\\])agy-entry\.mjs$/.test(args[0] ?? "");
    return bundled || manual ? [{ index, env }] : [];
  });
  const match = matches[0];
  if (!match || matches.length !== 1) return;
  const current = getPluginSettingsValues(db, ANTIGRAVITY_PLUGIN);
  const values: Record<string, string> = {};
  const remaining = new Set(Object.keys(match.env));
  remaining.delete("AGY_SKIP_DOWNLOAD");
  for (const [key, variable] of [
    ["accountHome", "HOME"],
    ["cliPath", "AGY_BIN"],
    ["stateDir", "AGY_ACP_STATE_DIR"],
    ["conversationsDir", "AGY_CONVERSATIONS_DIR"],
  ] as const) {
    remaining.delete(variable);
    const value = match.env[variable]?.trim();
    if (value && current[key] === undefined)
      values[key] = JSON.stringify(value);
  }
  setPluginSettingsValues(db, ANTIGRAVITY_PLUGIN, values);
  if (remaining.size > 0) return;
  entries.splice(match.index, 1);
  setPluginSettingsValues(db, source, {
    customAgents: encodeSavedAgents(entries),
  });
}

function hadFullAccess(db: DbTransaction, threadId: string) {
  const row = getLastStoredTurnRequestEvent(db, threadId);
  if (!row) return false;
  try {
    return z
      .object({ execution: z.object({ permissionMode: z.literal("full") }) })
      .safeParse(JSON.parse(row.data)).success;
  } catch {
    return false;
  }
}

export function migrateAntigravity(db: DbConnection) {
  db.transaction((tx) => {
    if (!claimPluginSuccession(tx, "antigravity-v1")) return;
    const upgrades = listAntigravityThreads(tx, migration).map(
      ({ threadId, providerId, hostId }) => {
        const session = getStoredProviderSession(tx, threadId);
        const identity = getIdentityHost(tx, threadId);
        const nativeId =
          providerId === migration.nativeProviderId && session.kind === "owned"
            ? session.providerThreadId
            : null;
        const failure =
          session.kind !== "owned" ||
          session.providerThreadId !== identity?.providerThreadId
            ? "Missing or ambiguous conversation identity."
            : !hostId || identity.hostId !== hostId
              ? "Original execution host unavailable or changed."
              : nativeId !== null && !z.guid().safeParse(nativeId).success
                ? "Invalid native conversation identity."
                : null;
        return {
          threadId,
          hostId,
          nativeId,
          failure,
          access: hadFullAccess(tx, threadId)
            ? ("full" as const)
            : ("pending" as const),
        };
      },
    );
    saveAntigravityUpgrades(tx, migration, upgrades);
    for (const source of migration.settingsSources)
      adoptManualLaunch(tx, source);
    const disabled = getDisabledProviderIds(tx);
    if (disabled.includes(migration.nativeProviderId))
      setDisabledProviderIds(tx, [
        ...new Set(
          disabled.map((id) =>
            id === migration.nativeProviderId ? migration.providerId : id,
          ),
        ),
      ]);
  });
}
