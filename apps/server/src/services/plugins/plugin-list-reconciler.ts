import { runningLinuxFork } from "@bb/config/app-update";
import {
  ANTIGRAVITY_PLUGIN,
  migrateAntigravity,
} from "./antigravity-upgrade.js";
import type { PluginReleaseSelection } from "./plugin-release-selection.js";
import {
  builtinSourceId,
  mergeAcpAgents,
  PLUGIN_SUCCESSIONS,
  type PluginSuccession,
} from "./plugin-succession.js";
import {
  type UpsertInstalledPluginInput,
  type DbQueryConnection,
  getPluginKvValue,
  setPluginKvValue,
  claimPluginSuccession,
  deleteAllPluginKvValues,
  deleteInstalledPlugin,
  getInstalledPlugin,
  getPluginSettingsValues,
  getPluginSourceInstall,
  getUserPluginChoice,
  listInstalledPlugins,
  listPluginSourceInstalls,
  listUserPluginChoices,
  recordUserPluginEnabledChoice,
  setInstalledPluginEnabled,
  setPluginSettingsValues,
  upsertInstalledPlugin,
  upsertPluginSourceInstall,
  type InstalledPluginRow,
  type PluginInstalledBy,
} from "@bb/db";
import { builtinPluginSource } from "./builtin-registry.js";
import {
  bundledReleaseProvenance,
  type BundledPluginRelease,
  planPluginList,
  planRetirements,
  type PluginListState,
  type PluginListStep,
  type PluginOffer,
  type PluginOfferSource,
  type PluginRetirementStep,
} from "./plugin-list-plan.js";
import type { PluginServiceDeps } from "./plugin-service-internal.js";

interface ReleaseWrite {
  sourceId: string;
  sourceName: string;
  pluginId: string;
  install: PluginOffer["install"];
  release: BundledPluginRelease;
  enabled: boolean;
  installedBy: PluginInstalledBy;
}

interface PluginListReconcilerContext {
  selection: PluginReleaseSelection;
  deps: Pick<PluginServiceDeps, "db" | "logger">;
  emptyPluginUpdateState: () => {
    readonly lastCheckAt: null;
    readonly availableCompatibleVersion: null;
    readonly newestIncompatibleVersion: null;
    readonly statusDetail: null;
  };
  removeInstalled: (row: InstalledPluginRow) => Promise<void>;
  deleteRetiredPluginData: (row: InstalledPluginRow) => Promise<void>;
}

function readState(deps: PluginListReconcilerContext["deps"]): PluginListState {
  return {
    installed: new Map(
      listInstalledPlugins(deps.db).map((row) => [row.id, row]),
    ),
    records: new Map(
      listPluginSourceInstalls(deps.db).map((row) => [row.pluginId, row]),
    ),
    choices: new Map(
      listUserPluginChoices(deps.db).map((row) => [row.pluginId, row]),
    ),
  };
}

function findBundledOffer(
  sources: readonly PluginOfferSource[],
  pluginId: string,
) {
  for (const source of sources) {
    const offer = source.offers.find(
      (candidate) => candidate.pluginId === pluginId,
    );
    if (offer?.release.kind === "bundled")
      return { source, offer, release: offer.release };
  }
  return undefined;
}

export function createPluginListReconciler(
  context: PluginListReconcilerContext,
) {
  const { deps } = context;
  const logger = deps.logger;

  async function retire(step: PluginRetirementStep): Promise<void> {
    const { retirement } = step;
    const row = getInstalledPlugin(deps.db, retirement.pluginId);
    if (row === undefined) return;
    let enabledSuccessor = false;
    if (row.enabled) {
      const carried = getPluginSettingsValues(
        deps.db,
        row.id,
        retirement.carriedSettings,
      );
      if (Object.keys(carried).length > 0) {
        setPluginSettingsValues(deps.db, retirement.successorPluginId, carried);
      }
      const successor = getInstalledPlugin(
        deps.db,
        retirement.successorPluginId,
      );
      const choice = getUserPluginChoice(deps.db, retirement.successorPluginId);
      if (successor !== undefined) {
        if (!successor.enabled) {
          recordUserPluginEnabledChoice(
            deps.db,
            successor.id,
            true,
            Date.now(),
          );
          setInstalledPluginEnabled(deps.db, successor.id, true);
          enabledSuccessor = true;
        }
      } else if (choice?.removedAt != null) {
        recordUserPluginEnabledChoice(
          deps.db,
          retirement.successorPluginId,
          true,
          Date.now(),
        );
        const offer = step.successorOffer;
        if (offer !== undefined && offer.release.kind === "bundled") {
          writeRelease({
            sourceId: step.sourceId,
            sourceName: step.sourceName,
            pluginId: offer.pluginId,
            install: offer.install,
            release: offer.release,
            enabled: true,
            installedBy: offer.install === "automatic" ? "source" : "user",
          });
          enabledSuccessor = true;
        }
      }
    }
    await context.deleteRetiredPluginData(row);
    deleteAllPluginKvValues(deps.db, row.id);
    deleteInstalledPlugin(deps.db, row.id);
    logger.info(
      row.enabled
        ? `plugin ${row.id} retired; its settings moved to ${retirement.successorPluginId}${enabledSuccessor ? ", which is now enabled" : ""}`
        : `plugin ${row.id} retired; ${retirement.successorPluginId} replaces it`,
    );
  }

  function writeRelease(
    step: ReleaseWrite,
    db: DbQueryConnection = deps.db,
  ): void {
    const existing = getInstalledPlugin(db, step.pluginId);
    const release: UpsertInstalledPluginInput = {
      id: step.pluginId,
      source: builtinPluginSource(step.release.name),
      provenance: bundledReleaseProvenance(
        step.release.name,
        step.install,
        existing,
      ),
      sourceIntent: { kind: "builtin", name: step.release.name },
      exactResolution: { kind: "builtin" },
      updateState: context.emptyPluginUpdateState(),
      activeArtifactId: null,
      rootDir: step.release.rootDir,
      version: step.release.version,
      enabled: step.enabled,
    };
    if (
      existing &&
      existing.sourceKind !== "builtin" &&
      step.sourceId !== "bb" &&
      step.sourceId === builtinSourceId(step.pluginId)
    ) {
      context.selection.adopt(step.sourceId, release);
      if (getPluginSourceInstall(db, step.pluginId)?.sourceId === step.sourceId)
        return;
    } else {
      upsertInstalledPlugin(db, release);
    }
    upsertPluginSourceInstall(db, {
      pluginId: step.pluginId,
      sourceId: step.sourceId,
      sourceName: step.sourceName,
      installedBy: step.installedBy,
      updatedAt: Date.now(),
    });
  }

  async function withdraw(
    step: Extract<PluginListStep, { kind: "withdraw" }>,
  ): Promise<void> {
    const row = getInstalledPlugin(deps.db, step.pluginId);
    if (row === undefined) return;
    await context.removeInstalled(row);
    logger.info(
      `plugin ${row.id} removed because source ${step.sourceId} no longer offers it; its settings, secrets, stored files, and schedules were deleted`,
    );
  }

  const pending = new Map<string, string>();

  function finishPendingSuccession(pluginId: string) {
    const predecessor = pending.get(pluginId);
    if (predecessor !== undefined)
      deps.db.transaction((tx) => claimPluginSuccession(tx, predecessor));
  }

  function applySuccession(
    sources: readonly PluginOfferSource[],
    { predecessor, successor, settings = [], kv = [] }: PluginSuccession,
  ) {
    const target =
      successor === null ? null : findBundledOffer(sources, successor);
    if (
      target === undefined &&
      !sources.some((source) =>
        source.offers.some((offer) => offer.pluginId === successor),
      )
    )
      return;
    deps.db.transaction((tx) => {
      const row = getInstalledPlugin(tx, predecessor);
      if (target === undefined && row) {
        if (predecessor === successor) return;
        if (row.enabled && successor !== null) {
          pending.set(predecessor, predecessor);
          pending.set(successor, predecessor);
          return;
        }
      }
      if (!claimPluginSuccession(tx, predecessor) || target === undefined)
        return;
      if (!row || row.sourceKind === "builtin") return;
      if (target === null) {
        if (row.enabled) setInstalledPluginEnabled(tx, predecessor, false);
        return;
      }
      const { source, offer, release } = target;
      const successorId = offer.pluginId;
      const adopt = (enabled: boolean) =>
        writeRelease(
          {
            sourceId: source.id,
            sourceName: source.displayName,
            pluginId: successorId,
            install: offer.install,
            release,
            enabled,
            installedBy:
              getPluginSourceInstall(tx, successorId)?.installedBy ?? "user",
          },
          tx,
        );
      if (predecessor === successorId) {
        adopt(row.enabled);
        return;
      }
      if (!row.enabled) return;
      const existing = getInstalledPlugin(tx, successorId);
      if (existing && existing.sourceKind !== "builtin") return;
      if (settings.length > 0) {
        const values = getPluginSettingsValues(tx, predecessor, settings);
        if (
          successorId === "provider-acp" &&
          values.customAgents !== undefined
        ) {
          const { customAgents } = getPluginSettingsValues(tx, successorId, [
            "customAgents",
          ]);
          if (customAgents !== undefined)
            values.customAgents = mergeAcpAgents(
              values.customAgents,
              customAgents,
            );
        }
        setPluginSettingsValues(tx, successorId, values);
      }
      for (const key of kv) {
        const value = getPluginKvValue(tx, predecessor, key);
        if (value !== undefined) setPluginKvValue(tx, successorId, key, value);
      }
      adopt(true);
      recordUserPluginEnabledChoice(tx, successorId, true, Date.now());
      setInstalledPluginEnabled(tx, predecessor, false);
    });
  }

  async function reconcileBeforeLoad(
    sources: readonly PluginOfferSource[],
  ): Promise<void> {
    for (const step of planRetirements(sources, readState(deps))) {
      await retire(step);
    }
    for (const rule of PLUGIN_SUCCESSIONS) applySuccession(sources, rule);
    for (const step of planPluginList(sources, readState(deps))) {
      if (step.kind === "withdraw") {
        await withdraw(step);
        continue;
      }
      if (step.kind === "skip") {
        if (step.reason !== "removed-by-you") {
          logger.warn(
            `plugin ${step.pluginId} from source ${step.sourceId} skipped: ${step.detail}`,
          );
        }
        continue;
      }
      try {
        if (step.kind === "set-enabled") {
          setInstalledPluginEnabled(deps.db, step.pluginId, step.enabled);
        } else {
          writeRelease({
            ...step,
            installedBy: step.kind === "install" ? "source" : step.installedBy,
          });
        }
      } catch (error) {
        logger.warn(
          `plugin ${step.pluginId}: ${step.kind} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (runningLinuxFork && getInstalledPlugin(deps.db, ANTIGRAVITY_PLUGIN))
      migrateAntigravity(deps.db);
  }

  return { reconcileBeforeLoad, finishPendingSuccession };
}
