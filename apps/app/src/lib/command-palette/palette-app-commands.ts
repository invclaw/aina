import { DEFAULT_LOCALE, type AppCommandId } from "@bb/domain";
import { getAppI18nLocale } from "@/lib/i18n/create-namespace";
import { APP_COMMAND_GROUPS } from "@/lib/app-command-metadata";
import type { AppShortcutPresentation } from "@/lib/app-keybindings";
import type { PaletteAction } from "./palette-action";
import {
  localizeAppCommandGroupLabel,
  localizeAppCommandLabel,
} from "./palette-i18n";

export const PALETTE_COMMAND_IDS: readonly AppCommandId[] =
  APP_COMMAND_GROUPS.flatMap((group) =>
    group.commands
      .filter((metadata) => metadata.paletteVisible)
      .map((metadata) => metadata.command),
  );

export function paletteActionIdForCommand(command: AppCommandId): string {
  return `app:${command}`;
}

export interface BuildAppCommandActionsArgs {
  target: EventTarget | null;
  isCommandAvailable: (
    command: AppCommandId,
    target: EventTarget | null,
  ) => boolean;
  dispatch: (command: AppCommandId, target: EventTarget | null) => void;
  shortcuts: ReadonlyMap<AppCommandId, AppShortcutPresentation>;
  locale?: string;
}

export function buildAppCommandActions(
  args: BuildAppCommandActionsArgs,
): PaletteAction[] {
  const locale = args.locale ?? getAppI18nLocale();
  const actions: PaletteAction[] = [];
  for (const group of APP_COMMAND_GROUPS) {
    const localizedGroup = localizeAppCommandGroupLabel(group.label, locale);
    for (const metadata of group.commands) {
      if (!metadata.paletteVisible) continue;
      const command = metadata.command;
      if (!args.isCommandAvailable(command, args.target)) continue;
      const localizedTitle = localizeAppCommandLabel(
        command,
        metadata.label,
        locale,
      );
      actions.push({
        id: paletteActionIdForCommand(command),
        bucket: group.label === "Threads" ? "Threads" : "Actions",
        group: localizedGroup,
        title: localizedTitle,
        ...(locale !== DEFAULT_LOCALE
          ? { aliases: [metadata.label, group.label] }
          : {}),
        shortcut: args.shortcuts.get(command) ?? null,
        run: () => args.dispatch(command, args.target),
      });
    }
  }
  return actions;
}
