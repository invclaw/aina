import {
  pluginCommandId,
  type PluginCommandId,
  type PluginLocaleCatalog,
} from "@bb/domain";
import { splitPluginDisplayName } from "@bb/domain/plugin-display-name";
import type {
  ExperimentalPluginActionContext,
  PluginCommandContext,
} from "@get-bb/plugin-sdk";
import type { ResolvedAppNavigationHostCapabilities } from "@/lib/app-navigation-host";
import type { BindPluginActionContext } from "@/lib/plugin-navigation-hooks";
import { bindFocusedSurfaceActionContext } from "@/lib/plugin-action-context-provider";
import { createRetiredOpenPanel } from "@/lib/plugin-panel-controller";
import type { PluginCommandPaletteActionSlot } from "@/lib/plugin-slots";
import { getPluginDisplayName } from "@/lib/plugin-logos";
import {
  getPluginLocalesSnapshot,
  localizePluginCommandTitle,
  localizePluginDisplayName,
} from "@/lib/plugin-locales";
import type { PaletteAction } from "./palette-action";

type AppCommandSlot = Extract<
  PluginCommandPaletteActionSlot,
  { target: "app" }
>;
type ComposerCommandSlot = Extract<
  PluginCommandPaletteActionSlot,
  { target: "composer" }
>;

export interface BuildPluginPaletteActionsArgs {
  slots: readonly AppCommandSlot[];
  threadId: string | null;
  projectId: string | null;
  actionContext: (pluginId: string) => ExperimentalPluginActionContext;
  pluginLocales?: Readonly<Record<string, PluginLocaleCatalog>>;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function actionContext(
  slot: AppCommandSlot,
  args: BuildPluginPaletteActionsArgs,
): PluginCommandContext {
  const shared = args.actionContext(slot.pluginId);
  const context: PluginCommandContext & {
    openPanel: ReturnType<typeof createRetiredOpenPanel>;
  } = {
    ...shared,
    threadId: args.threadId,
    projectId: args.projectId,
    openPanel: createRetiredOpenPanel(shared.panel),
  };
  return context;
}

export function buildPluginPaletteActions(
  args: BuildPluginPaletteActionsArgs,
): PaletteAction[] {
  const pluginLocales = args.pluginLocales ?? getPluginLocalesSnapshot();
  const actions: PaletteAction[] = [];
  for (const slot of args.slots) {
    const context = actionContext(slot, args);
    if (slot.isAvailable !== undefined) {
      let available: boolean;
      try {
        available = slot.isAvailable(context);
      } catch (error) {
        console.warn(
          `[plugin:${slot.pluginId}] commandPaletteAction "${slot.id}" isAvailable failed: ${describeError(error)}`,
        );
        continue;
      }
      if (!available) continue;
    }
    const englishGroup = getPluginDisplayName(slot.pluginId);
    const localizedGroup = localizePluginDisplayName(
      slot.pluginId,
      englishGroup,
      pluginLocales,
    );
    const group =
      localizedGroup === englishGroup
        ? englishGroup
        : splitPluginDisplayName(localizedGroup).name;
    const title = localizePluginCommandTitle(
      slot.pluginId,
      slot.id,
      slot.title,
      pluginLocales,
    );
    const hasTranslation = title !== slot.title || group !== englishGroup;
    actions.push({
      id: `plugin:${slot.pluginId}/${slot.id}`,
      bucket: "Plugins",
      group,
      title,
      ...(hasTranslation ? { aliases: [slot.title, englishGroup] } : {}),
      shortcut: null,
      run: () => {
        const warn = (error: unknown) => {
          console.warn(
            `[plugin:${slot.pluginId}] commandPaletteAction "${slot.id}" failed: ${describeError(error)}`,
          );
        };
        try {
          const result = slot.run(context);
          if (result instanceof Promise) result.catch(warn);
        } catch (error) {
          warn(error);
        }
      },
    });
  }
  return actions;
}

export interface BuildPluginComposerCommandActionsArgs {
  slots: readonly ComposerCommandSlot[];
  target: EventTarget | null;
  isCommandAvailable: (
    command: PluginCommandId,
    target: EventTarget | null,
  ) => boolean;
  dispatch: (command: PluginCommandId, target: EventTarget | null) => void;
  pluginLocales?: Readonly<Record<string, PluginLocaleCatalog>>;
}

export function buildFocusedSurfacePaletteActions({
  bind,
  host,
  ...args
}: Omit<BuildPluginPaletteActionsArgs, "actionContext"> & {
  bind: BindPluginActionContext;
  host: ResolvedAppNavigationHostCapabilities;
}): PaletteAction[] {
  return buildPluginPaletteActions({
    ...args,
    actionContext: bindFocusedSurfaceActionContext(bind, host),
  });
}

export function buildPluginComposerCommandActions(
  args: BuildPluginComposerCommandActionsArgs,
): PaletteAction[] {
  const pluginLocales = args.pluginLocales ?? getPluginLocalesSnapshot();
  return args.slots.flatMap((slot) => {
    const command = pluginCommandId(slot.pluginId, slot.id);
    if (!args.isCommandAvailable(command, args.target)) return [];
    const englishGroup = getPluginDisplayName(slot.pluginId);
    const localizedGroup = localizePluginDisplayName(
      slot.pluginId,
      englishGroup,
      pluginLocales,
    );
    const group =
      localizedGroup === englishGroup
        ? englishGroup
        : splitPluginDisplayName(localizedGroup).name;
    const title = localizePluginCommandTitle(
      slot.pluginId,
      slot.id,
      slot.title,
      pluginLocales,
    );
    const hasTranslation = title !== slot.title || group !== englishGroup;
    return [
      {
        id: command,
        bucket: "Plugins",
        group,
        title,
        ...(hasTranslation ? { aliases: [slot.title, englishGroup] } : {}),
        shortcut: null,
        run: () => args.dispatch(command, args.target),
      },
    ];
  });
}
