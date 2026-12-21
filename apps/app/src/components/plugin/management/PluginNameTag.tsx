import {
  splitPluginDisplayName,
  type PluginNameTag as PluginNameTagValue,
} from "@bb/domain/plugin-display-name";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { cn } from "@bb/shared-ui/lib/utils";

const TONE_CLASS: Record<PluginNameTagValue["tone"], string> = {
  attention: "border-attention/50 bg-surface-attention text-foreground",
  neutral: "border-border bg-surface-recessed text-muted-foreground",
};

const pluginTagI18n = createAppI18n(
  "components-plugin-management-plugin-name-tag",
  {
    en: {
      experimental: "Experimental",
      earlyAccess: "Early access",
      beta: "Beta",
    },
  },
);

export function PluginNameTag({
  tag,
  className,
}: {
  tag: PluginNameTagValue;
  className?: string;
}) {
  const { locale, t } = pluginTagI18n.useTranslate();
  const normalized = tag.label.trim().toLowerCase();
  const localizedLabel =
    locale === "en"
      ? tag.label
      : normalized === "experimental"
        ? t("experimental")
        : normalized === "early access"
          ? t("earlyAccess")
          : normalized === "beta"
            ? t("beta")
            : tag.label;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 align-middle text-2xs font-medium leading-none",
        TONE_CLASS[tag.tone],
        className,
      )}
    >
      <span className="truncate">{localizedLabel}</span>
    </span>
  );
}

export function PluginNameTagSlot({ tag }: { tag: PluginNameTagValue }) {
  return (
    <span className="flex min-w-0 flex-1 overflow-hidden">
      <PluginNameTag tag={tag} className="min-w-0 shrink" />
    </span>
  );
}

export function PluginDisplayName({
  displayName,
  nameClassName,
}: {
  displayName: string;
  nameClassName?: string;
}) {
  const { name, tag } = splitPluginDisplayName(displayName);
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={nameClassName}>{name}</span>
      {tag ? <PluginNameTag tag={tag} /> : null}
    </span>
  );
}
