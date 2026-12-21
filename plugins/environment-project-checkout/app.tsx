import {
  localeCatalogs,
  branchPrefixes,
  currentPrefixes,
} from "./app-locales.js";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  BRANCH_PICKER_CONTENT_CLASS_NAME,
  BranchPickerNavigation,
  BranchPickerRow,
  BranchPickerSearch,
  BranchPickerSectionHeader,
} from "@bb/shared-ui/branch-picker-primitives";
import { Button } from "@bb/shared-ui/button";
import {
  COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
  COARSE_POINTER_COMPACT_ICON_SIZE_SHRINK_CLASS,
} from "@bb/shared-ui/coarse-pointer-sizing";
import { Icon } from "@bb/shared-ui/icon";
import {
  experimental_createPluginI18n,
  experimental_getLocale,
} from "@get-bb/plugin-sdk/app";
import { cn } from "@bb/shared-ui/lib/utils";
import { LIST_HOVER_TRANSITION } from "@bb/shared-ui/motion";
import {
  OPTION_BASE_CLASS_NAME,
  OPTION_INTERACTIVE_CLASS_NAME,
  OPTION_MUTED_CLASS_NAME,
  OPTION_TRIGGER_CONTENT_CLASS_NAME,
} from "@bb/shared-ui/option-display";
import { blurActiveKeyboardInputWithin } from "@bb/shared-ui/overlay-trigger";
import { Popover, PopoverContent, PopoverTrigger } from "@bb/shared-ui/popover";
import {
  definePluginApp,
  experimental_useBranches,
  experimental_useCheckoutState,
  type CheckoutState,
  type JsonValue,
  type PluginEnvironmentProviderInputsProps,
} from "@get-bb/plugin-sdk/app";
import type { CheckoutBranchSelection } from "./contract.js";
import { PROJECT_CHECKOUT_ENVIRONMENT_PROVIDER_ID } from "./provider-id.js";

const checkoutPluginI18n = experimental_createPluginI18n({
  en: {
    newBranch: "New branch",
    newWord: "New",
    branchWord: "branch",
    merge: "Merge",
    rebase: "Rebase",
    cherryPick: "Cherry-pick",
    revert: "Revert",
    operation: "Operation",
    checking: "Checking",
    checkingReason: "Checking checkout state",
    checkingGuidance: "Checking whether branch changes are available…",
    unknown: "Unknown",
    unknownReason: "Checkout state is unavailable",
    unknownGuidance:
      "Branch changes are unavailable because this checkout could not be inspected.",
    conflicts: "Conflicts",
    conflictsReason: "Checkout blocked by unresolved conflicts",
    conflictsGuidance:
      "Resolve the conflicts and finish or abort the Git operation to change branches.",
    inProgressReason: "Checkout blocked by an in-progress {op}",
    inProgressGuidance: "Finish or abort the {op} to change branches.",
    dirty: "Dirty",
    dirtyReason: "Checkout blocked by uncommitted changes",
    dirtyGuidance:
      "Commit or stash the uncommitted changes in this checkout to create or switch branches.",
    detached: "Detached",
    detachedReason: "Checkout blocked while HEAD is detached",
    detachedGuidance:
      "Attach HEAD to a branch in this checkout to create or switch branches here.",
    emptyRepo: "Empty repo",
    emptyRepoReason: "Checkout blocked before the first commit",
    emptyRepoGuidance:
      "Create the first commit in this checkout to create or switch branches.",
    currentBranchMenu: "Current: {branch}",
    currentDetached: "Current (detached)",
    currentEmptyRepo: "Current (empty repo)",
    checkingCheckout: "Checking checkout",
    unknownCheckout: "Unknown checkout",
    currentBranchTrigger: "Current ({branch})",
    currentWord: "Current",
    defaultBranch: "Default branch",
    checkoutBranchLabel: "Checkout: {name}",
    newBranchFromLabel: "New branch from: {base}",
    checkoutBranchTitle: "Checkout branch: {name}",
    createNewBranchTitle: "Create a new branch from {base}",
    useDefaultBranchTitle: "Use the repository’s default branch",
    branchAria: "Branch",
    startFrom: "Start from:",
    searchBranches: "Search branches",
    checkoutExistingTitle: "Checkout an existing branch",
    checkoutWord: "Checkout",
    branchFromHeader: "Branch from:",
    checkoutHeader: "Checkout:",
    useQuery: "Use {query}",
    loadingBranches: "Loading branches...",
    noLocalBranches: "No local branches found.",
    noBranches: "No branches found.",
  },
  ...localeCatalogs,
});

const CREATE_NEW_BRANCH_LABEL = "New branch";
const CURRENT_ROW_VALUE = "intent:current";
const NEW_BRANCH_ROW_VALUE = "intent:new";
const CHECKOUT_ROW_VALUE = "intent:checkout";
const USE_QUERY_ROW_VALUE = "use-query";
const BRANCH_LABEL_PREFIXES = [
  "Current:",
  "Checkout:",
  "New branch from:",
  ...branchPrefixes,
] as const;
const CURRENT_PARENTHESES_LABEL_PREFIXES = [
  { prefix: "Current (", word: "Current" },
  ...currentPrefixes,
] as const;

interface CheckoutInputsValue {
  path: string | null;
  branch: CheckoutBranchSelection | null;
}

interface CheckoutBlocker {
  label: string;
  reason: string;
  guidance: string;
}

type CheckoutIntent = "current" | "new" | "checkout";

type BranchLabelParts =
  | { kind: "plain"; value: string }
  | { kind: "prefixed"; prefix: string; value: string }
  | { kind: "parenthetical"; prefix: string; value: string };

function readBranch(
  branch: JsonValue | undefined,
): CheckoutBranchSelection | null {
  if (typeof branch !== "object" || branch === null || Array.isArray(branch)) {
    return null;
  }
  if (branch.kind === "existing" && typeof branch.name === "string") {
    return { kind: "existing", name: branch.name };
  }
  if (branch.kind === "new" && typeof branch.baseBranch === "string") {
    return { kind: "new", baseBranch: branch.baseBranch };
  }
  return null;
}

export function readCheckoutInputs(
  value: JsonValue | null,
): CheckoutInputsValue {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { path: null, branch: null };
  }
  return {
    path: typeof value.path === "string" ? value.path : null,
    branch: readBranch(value.branch),
  };
}

export function buildCheckoutInputs(inputs: CheckoutInputsValue): JsonValue {
  return {
    ...(inputs.path === null ? {} : { path: inputs.path }),
    ...(inputs.branch === null ? {} : { branch: inputs.branch }),
  };
}

function operationName(
  state: CheckoutState,
  locale = experimental_getLocale(),
): string {
  switch (state.operation.kind) {
    case "merge":
      return checkoutPluginI18n.tFor(locale, "merge");
    case "rebase":
      return checkoutPluginI18n.tFor(locale, "rebase");
    case "cherry-pick":
      return checkoutPluginI18n.tFor(locale, "cherryPick");
    case "revert":
      return checkoutPluginI18n.tFor(locale, "revert");
    case "unknown":
      return checkoutPluginI18n.tFor(locale, "operation");
    case "none":
      return "";
  }
}

export function checkoutBlocker(
  state: CheckoutState,
  locale = experimental_getLocale(),
): CheckoutBlocker | null {
  if (state.isGit === null) {
    return {
      label: checkoutPluginI18n.tFor(locale, "checking"),
      reason: checkoutPluginI18n.tFor(locale, "checkingReason"),
      guidance: checkoutPluginI18n.tFor(locale, "checkingGuidance"),
    };
  }
  if (!state.isGit) {
    return {
      label: checkoutPluginI18n.tFor(locale, "unknown"),
      reason: checkoutPluginI18n.tFor(locale, "unknownReason"),
      guidance: checkoutPluginI18n.tFor(locale, "unknownGuidance"),
    };
  }
  if (state.operation.kind !== "none") {
    if (state.operation.hasConflicts) {
      return {
        label: checkoutPluginI18n.tFor(locale, "conflicts"),
        reason: checkoutPluginI18n.tFor(locale, "conflictsReason"),
        guidance: checkoutPluginI18n.tFor(locale, "conflictsGuidance"),
      };
    }
    const name = operationName(state, locale);
    const opParam = locale === "en" ? name.toLowerCase() : name;
    return {
      label: name,
      reason: checkoutPluginI18n.tFor(locale, "inProgressReason", {
        op: opParam,
      }),
      guidance: checkoutPluginI18n.tFor(locale, "inProgressGuidance", {
        op: opParam,
      }),
    };
  }
  if (state.dirty) {
    return {
      label: checkoutPluginI18n.tFor(locale, "dirty"),
      reason: checkoutPluginI18n.tFor(locale, "dirtyReason"),
      guidance: checkoutPluginI18n.tFor(locale, "dirtyGuidance"),
    };
  }
  if (state.detached) {
    return {
      label: checkoutPluginI18n.tFor(locale, "detached"),
      reason: checkoutPluginI18n.tFor(locale, "detachedReason"),
      guidance: checkoutPluginI18n.tFor(locale, "detachedGuidance"),
    };
  }
  if (state.unborn) {
    return {
      label: checkoutPluginI18n.tFor(locale, "emptyRepo"),
      reason: checkoutPluginI18n.tFor(locale, "emptyRepoReason"),
      guidance: checkoutPluginI18n.tFor(locale, "emptyRepoGuidance"),
    };
  }
  return null;
}

function currentMenuLabel(
  state: CheckoutState,
  locale = experimental_getLocale(),
): string {
  if (state.currentBranch !== null) {
    return checkoutPluginI18n.tFor(locale, "currentBranchMenu", {
      branch: state.currentBranch,
    });
  }
  if (state.detached) {
    return checkoutPluginI18n.tFor(locale, "currentDetached");
  }
  if (state.unborn) {
    return checkoutPluginI18n.tFor(locale, "currentEmptyRepo");
  }
  if (state.isGit === null) {
    return checkoutPluginI18n.tFor(locale, "checkingCheckout");
  }
  return checkoutPluginI18n.tFor(locale, "unknownCheckout");
}

function currentTriggerLabel(
  state: CheckoutState,
  locale = experimental_getLocale(),
): string {
  return state.currentBranch === null
    ? currentMenuLabel(state, locale)
    : checkoutPluginI18n.tFor(locale, "currentBranchTrigger", {
        branch: state.currentBranch,
      });
}

function resolveCheckoutIntent(
  branch: CheckoutBranchSelection | null,
): CheckoutIntent {
  if (branch?.kind === "new") return "new";
  if (branch?.kind === "existing") return "checkout";
  return "current";
}

function splitBranchLabel(label: string): BranchLabelParts {
  for (const item of CURRENT_PARENTHESES_LABEL_PREFIXES) {
    if (label.startsWith(item.prefix) && label.endsWith(")")) {
      return {
        kind: "parenthetical",
        prefix: item.word,
        value: label.slice(item.prefix.length, -1),
      };
    }
  }
  for (const prefix of BRANCH_LABEL_PREFIXES) {
    const prefixWithSpace = `${prefix} `;
    if (label.startsWith(prefixWithSpace)) {
      return {
        kind: "prefixed",
        prefix,
        value: label.slice(prefixWithSpace.length),
      };
    }
    if (prefix.endsWith("：") && label.startsWith(prefix)) {
      return {
        kind: "prefixed",
        prefix,
        value: label.slice(prefix.length),
      };
    }
  }
  return { kind: "plain", value: label };
}

function BranchPickerText({
  label,
  className,
  compactAffixesInPromptbox = false,
  wrap = false,
}: {
  label: string;
  className?: string;
  compactAffixesInPromptbox?: boolean;
  wrap?: boolean;
}) {
  const { t } = checkoutPluginI18n.useI18n();
  const valueClassName = wrap
    ? "min-w-0 whitespace-normal break-words"
    : "min-w-0 truncate";
  const compactAffixProps = compactAffixesInPromptbox
    ? { "data-promptbox-hide-compact": "" }
    : {};
  if (label === CREATE_NEW_BRANCH_LABEL || label === t("newBranch")) {
    return (
      <span className={cn("flex min-w-0 items-baseline gap-1", className)}>
        <span className={valueClassName}>{t("newWord")}</span>
        <span {...compactAffixProps} className="shrink-0 text-muted-foreground">
          {t("branchWord")}
        </span>
      </span>
    );
  }
  const parts = splitBranchLabel(label);
  if (parts.kind === "plain") {
    return <span className={cn(valueClassName, className)}>{parts.value}</span>;
  }
  if (parts.kind === "parenthetical") {
    return (
      <span
        className={cn(
          "flex min-w-0 items-baseline",
          wrap && "flex-wrap",
          className,
        )}
      >
        <span {...compactAffixProps} className="shrink-0 text-muted-foreground">
          {parts.prefix} (
        </span>
        <span className={cn(valueClassName, "font-medium text-foreground")}>
          {parts.value}
        </span>
        <span {...compactAffixProps} className="shrink-0 text-muted-foreground">
          )
        </span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        "flex min-w-0 items-baseline gap-1",
        wrap && "flex-wrap",
        className,
      )}
    >
      <span {...compactAffixProps} className="shrink-0 text-muted-foreground">
        {parts.prefix}
      </span>
      <span className={cn(valueClassName, "font-medium text-foreground")}>
        {parts.value}
      </span>
    </span>
  );
}

function branchRowValue(branch: string): string {
  return `branch:${branch}`;
}

function filterBranches(branches: readonly string[], query: string): string[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) return [...branches];
  return branches.filter((branch) =>
    branch.toLowerCase().includes(normalizedQuery),
  );
}

function orderBranches(
  branches: readonly string[],
  selected: string | null,
): string[] {
  if (selected === null || !branches.includes(selected)) return [...branches];
  return [selected, ...branches.filter((branch) => branch !== selected)];
}

function CheckoutInputsControl({
  projectId,
  target,
  value,
  onChange,
}: PluginEnvironmentProviderInputsProps) {
  const { locale, t } = checkoutPluginI18n.useI18n();
  const hostId = target.kind === "existing-host" ? target.hostId : null;
  const inputs = useMemo(() => readCheckoutInputs(value), [value]);
  const checkout = experimental_useCheckoutState({ hostId, projectId });
  const selectedCheckoutIntent = resolveCheckoutIntent(inputs.branch);
  const [checkoutIntent, setCheckoutIntent] = useState<CheckoutIntent>(
    selectedCheckoutIntent,
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const branchState = experimental_useBranches({
    hostId,
    projectId,
    query: deferredQuery.trim().toLowerCase(),
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const optionsScrollRef = useRef<HTMLDivElement>(null);
  const blocker = hostId === null ? null : checkoutBlocker(checkout, locale);
  const nextInputs = useMemo(
    () => buildCheckoutInputs({ branch: inputs.branch, path: inputs.path }),
    [inputs.branch, inputs.path],
  );
  const blockerReason = blocker?.reason ?? null;

  useEffect(() => {
    if (inputs.branch !== null && blockerReason !== null) {
      onChange({ status: "blocked", reason: blockerReason });
      return;
    }
    onChange({ status: "ready", value: nextInputs });
  }, [blockerReason, inputs.branch, nextInputs, onChange]);

  useEffect(() => {
    if (open) setCheckoutIntent(selectedCheckoutIntent);
  }, [open, selectedCheckoutIntent]);

  useEffect(() => {
    if (optionsScrollRef.current) optionsScrollRef.current.scrollTop = 0;
  }, [checkoutIntent, query]);

  const selectedBranchName =
    inputs.branch?.kind === "existing"
      ? inputs.branch.name
      : inputs.branch?.kind === "new"
        ? inputs.branch.baseBranch
        : null;
  const branchOptions = useMemo(() => {
    const branches =
      hostId === null
        ? branchState.remoteBranches
            .filter((branch) => branch.startsWith("origin/"))
            .map((branch) => branch.slice("origin/".length))
        : checkoutIntent === "new"
          ? [
              ...branchState.branches,
              ...branchState.remoteBranches.filter(
                (branch) => !branchState.branches.includes(branch),
              ),
            ]
          : [...branchState.branches];
    const filtered = filterBranches(branches, deferredQuery);
    const selectedBranch =
      query.trim().length === 0 ? selectedBranchName : null;
    return orderBranches(filtered, selectedBranch);
  }, [
    hostId,
    branchState.branches,
    branchState.remoteBranches,
    checkoutIntent,
    deferredQuery,
    query,
    selectedBranchName,
  ]);
  const currentOptionLabel =
    hostId === null ? t("defaultBranch") : currentMenuLabel(checkout, locale);
  const showBranchChooser = checkoutIntent !== "current";
  const showOptionsSearch = showBranchChooser && blocker === null;
  const searchHighlight =
    branchOptions[0] !== undefined
      ? branchRowValue(branchOptions[0])
      : hostId === null && query.trim()
        ? USE_QUERY_ROW_VALUE
        : undefined;
  const triggerLabel =
    inputs.branch?.kind === "existing"
      ? t("checkoutBranchLabel", { name: inputs.branch.name })
      : inputs.branch?.kind === "new"
        ? t("newBranchFromLabel", { base: inputs.branch.baseBranch })
        : hostId === null
          ? t("defaultBranch")
          : currentTriggerLabel(checkout, locale);
  const triggerTitle =
    blocker?.reason ??
    (inputs.branch?.kind === "existing"
      ? t("checkoutBranchTitle", { name: inputs.branch.name })
      : inputs.branch?.kind === "new"
        ? t("createNewBranchTitle", { base: inputs.branch.baseBranch })
        : hostId === null
          ? t("useDefaultBranchTitle")
          : currentMenuLabel(checkout, locale));
  const inputsDisabled = projectId === null;
  const updateBranch = (branch: CheckoutBranchSelection | null) => {
    onChange({
      status: "ready",
      value: buildCheckoutInputs({ path: inputs.path, branch }),
    });
  };
  const updateOpen = (nextOpen: boolean) => {
    if (!nextOpen) {
      blurActiveKeyboardInputWithin(inputRef.current);
      setQuery("");
    } else {
      void branchState.refresh().catch(() => undefined);
    }
    setOpen(nextOpen);
  };
  const closePicker = () => updateOpen(false);
  const selectBranchAndClose = (branch: string) => {
    updateBranch(
      checkoutIntent === "new"
        ? { kind: "new", baseBranch: branch }
        : { kind: "existing", name: branch },
    );
    closePicker();
  };

  return (
    <Popover open={open} onOpenChange={updateOpen}>
      <PopoverTrigger asChild disabled={inputsDisabled}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={inputsDisabled}
          aria-label={t("branchAria")}
          role="combobox"
          aria-expanded={open}
          className={cn(
            LIST_HOVER_TRANSITION,
            OPTION_BASE_CLASS_NAME,
            OPTION_INTERACTIVE_CLASS_NAME,
            OPTION_MUTED_CLASS_NAME,
          )}
        >
          <span
            className={OPTION_TRIGGER_CONTENT_CLASS_NAME}
            title={triggerTitle}
          >
            <Icon
              name="GitMerge"
              className={COARSE_POINTER_COMPACT_ICON_SIZE_SHRINK_CLASS}
            />
            <BranchPickerText
              label={triggerLabel}
              className="truncate"
              compactAffixesInPromptbox
            />
          </span>
          <Icon
            name="ChevronDown"
            className={cn(
              "shrink-0 text-muted-foreground",
              COARSE_POINTER_COMPACT_ICON_SIZE_CLASS,
            )}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={16}
        mobileTitle={t("startFrom")}
        autoFocusRef={showOptionsSearch ? inputRef : undefined}
        className={cn(
          BRANCH_PICKER_CONTENT_CLASS_NAME,
          showOptionsSearch && "md:min-w-40",
        )}
      >
        <BranchPickerNavigation
          highlight={searchHighlight}
          query={deferredQuery}
        >
          {showOptionsSearch ? (
            <BranchPickerSearch
              inputRef={inputRef}
              query={query}
              onQueryChange={setQuery}
              ariaLabel={t("searchBranches")}
            />
          ) : null}
          <div
            ref={optionsScrollRef}
            className="min-h-0 max-h-[60vh] overflow-y-auto overscroll-contain px-1 pb-1 pt-0 md:max-h-80"
            onWheel={(event) => event.stopPropagation()}
          >
            <BranchPickerSectionHeader label={t("startFrom")} sticky={false} />
            <BranchPickerRow
              value={CURRENT_ROW_VALUE}
              icon="GitMerge"
              selected={checkoutIntent === "current"}
              title={currentOptionLabel}
              onSelect={() => {
                setCheckoutIntent("current");
                updateBranch(null);
                closePicker();
              }}
            >
              <BranchPickerText
                label={currentOptionLabel}
                className="flex-1"
                wrap
              />
            </BranchPickerRow>
            <BranchPickerRow
              value={NEW_BRANCH_ROW_VALUE}
              disabled={blocker !== null}
              icon="Plus"
              selected={checkoutIntent === "new"}
              title={blocker?.reason ?? t("newBranch")}
              onSelect={() => {
                setCheckoutIntent("new");
                const baseBranch = selectedBranchName ?? checkout.currentBranch;
                if (baseBranch !== null) {
                  updateBranch({ kind: "new", baseBranch });
                }
              }}
            >
              <BranchPickerText
                label={t("newBranch")}
                className="flex-1"
                wrap
              />
            </BranchPickerRow>
            <BranchPickerRow
              value={CHECKOUT_ROW_VALUE}
              disabled={blocker !== null}
              icon="GitMerge"
              selected={checkoutIntent === "checkout"}
              title={blocker?.reason ?? t("checkoutExistingTitle")}
              onSelect={() => setCheckoutIntent("checkout")}
            >
              <BranchPickerText
                label={t("checkoutWord")}
                className="flex-1"
                wrap
              />
            </BranchPickerRow>
            {blocker !== null ? (
              <p
                role="status"
                className="px-2 py-2 text-xs leading-snug text-muted-foreground"
              >
                {blocker.guidance}
              </p>
            ) : null}
            {showBranchChooser ? (
              <>
                <div className="my-1 h-px bg-border/60" />
                <BranchPickerSectionHeader
                  label={
                    checkoutIntent === "new"
                      ? t("branchFromHeader")
                      : t("checkoutHeader")
                  }
                />
                {blocker === null ? (
                  <>
                    {branchOptions.map((branch) => (
                      <BranchPickerRow
                        key={branch}
                        value={branchRowValue(branch)}
                        icon="GitMerge"
                        selected={branch === selectedBranchName}
                        title={branch}
                        onSelect={() => selectBranchAndClose(branch)}
                      >
                        <BranchPickerText
                          label={branch}
                          className="flex-1"
                          wrap
                        />
                      </BranchPickerRow>
                    ))}
                    {hostId === null &&
                    query.trim() &&
                    !branchOptions.includes(query.trim()) ? (
                      <BranchPickerRow
                        value={USE_QUERY_ROW_VALUE}
                        icon="GitMerge"
                        selected={false}
                        title={t("useQuery", { query: query.trim() })}
                        onSelect={() => selectBranchAndClose(query.trim())}
                      >
                        <BranchPickerText
                          label={t("useQuery", { query: query.trim() })}
                          className="flex-1"
                          wrap
                        />
                      </BranchPickerRow>
                    ) : null}
                    {branchOptions.length === 0 &&
                    !(hostId === null && query.trim()) ? (
                      <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                        {branchState.isLoading
                          ? t("loadingBranches")
                          : checkoutIntent === "checkout"
                            ? t("noLocalBranches")
                            : t("noBranches")}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        </BranchPickerNavigation>
      </PopoverContent>
    </Popover>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_environmentProviderInputs({
    environmentProviderId: PROJECT_CHECKOUT_ENVIRONMENT_PROVIDER_ID,
    component: CheckoutInputsControl,
  });
});
