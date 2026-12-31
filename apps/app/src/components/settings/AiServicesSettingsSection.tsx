import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AiServiceSelection, AiTask, AiTextTask } from "@bb/domain";
import type {
  SetAiServiceSelectionRequest,
  SystemAiService,
  SystemAiServicesResponse,
  TestAiServiceResponse,
} from "@bb/server-contract";
import { Button } from "@bb/shared-ui/button";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";
import { SettingsSection } from "@bb/shared-ui/settings-section";
import { appToast } from "@/components/ui/app-toast";
import { useSystemAiServices } from "@/hooks/queries/system-settings-queries";
import { writeCachedAiServices } from "@/hooks/cache-owners/system-config-cache-owner";
import { sdk } from "@/lib/sdk";
import {
  ChoiceDropdownSetting,
  type ChoiceDropdownOption,
} from "@bb/shared-ui/settings-choice-dropdown";

type AiTaskTestResult = TestAiServiceResponse | { ok: false; message: string };

const AUTOMATIC_KEY = "automatic";
const OFF_KEY = "off";

interface AiTaskRow {
  task: AiTask;
  anchor: string;
  label: string;
  hint: string;
  offDescription: string;
  testTask: AiTextTask | null;
}

const aiServicesI18n = createAppI18n(
  "components-settings-ai-services-settings-section",
  {
    en: {
      threadTitleLabel: "Thread titles",
      threadTitleHint: "Branch names follow the title.",
      threadTitleOff: "Titles use the start of the prompt.",
      commitMessageLabel: "Commit messages",
      commitMessageHint: "Written when you use the Commit action.",
      commitMessageOff: "Commits say “bb: automated commit”.",
      voiceLabel: "Voice input",
      voiceHint: "Transcribes the microphone in the composer.",
      voiceOff: "Hides the microphone.",
      automatic: "Automatic",
      nothingShippedReady: "Nothing aina ships is ready right now.",
      currentlyUsing: "Currently using {name}.",
      fromPlugin: "From the {pluginId} plugin.",
      off: "Off",
      nothingReadyFallback: " Nothing is ready, so aina falls back.",
      usingService: " Using {name}.",
      pluginNotLoaded: " The {pluginId} plugin is not loaded.",
      testOk: " Test: “{text}” from {name} in {ms} ms.",
      testFailed: " Test failed: {message}",
      changeFailed: "Changing the AI service failed",
      requestFailed: "The request failed",
      loading: "Loading",
      unavailablePlugin: "Unavailable plugin",
      test: "Test",
      testing: "Testing…",
      testAria: "Test {label}",
    },
  },
);

function buildAiTaskRows(locale: string): readonly AiTaskRow[] {
  const t = (
    key: keyof typeof aiServicesI18n.catalog.en,
    params?: Readonly<Record<string, string | number>>,
  ) => aiServicesI18n.translate(locale, key, params);
  return [
    {
      task: "thread-title",
      anchor: "Thread titles",
      label: t("threadTitleLabel"),
      hint: t("threadTitleHint"),
      offDescription: t("threadTitleOff"),
      testTask: "thread-title",
    },
    {
      task: "commit-message",
      anchor: "Commit messages",
      label: t("commitMessageLabel"),
      hint: t("commitMessageHint"),
      offDescription: t("commitMessageOff"),
      testTask: "commit-message",
    },
    {
      task: "voice",
      anchor: "Voice input",
      label: t("voiceLabel"),
      hint: t("voiceHint"),
      offDescription: t("voiceOff"),
      testTask: null,
    },
  ];
}

function serviceKey(service: Pick<SystemAiService, "id" | "pluginId">): string {
  return `service:${service.pluginId}:${service.id}`;
}

function selectionKey(selection: AiServiceSelection): string {
  return selection.mode === "service"
    ? serviceKey({ id: selection.serviceId, pluginId: selection.pluginId })
    : selection.mode;
}

export function automaticServiceFor(
  view: SystemAiServicesResponse,
  task: AiTask,
): SystemAiService | null {
  return (
    view.services
      .filter(
        (service) =>
          service.automaticRank !== null &&
          service.tasks.includes(task) &&
          service.status.ready,
      )
      .sort((a, b) => (a.automaticRank ?? 0) - (b.automaticRank ?? 0))[0] ??
    null
  );
}

function serviceDescription(service: SystemAiService, locale: string): string {
  return service.status.ready
    ? aiServicesI18n.translate(locale, "fromPlugin", {
        pluginId: service.pluginId,
      })
    : service.status.message;
}

export function aiTaskOptions(
  view: SystemAiServicesResponse,
  row: Pick<AiTaskRow, "task" | "offDescription">,
  locale: string = getAppI18nLocale(),
): ChoiceDropdownOption[] {
  const automatic = automaticServiceFor(view, row.task);
  return [
    {
      key: AUTOMATIC_KEY,
      title: aiServicesI18n.translate(locale, "automatic"),
      description:
        automatic === null
          ? aiServicesI18n.translate(locale, "nothingShippedReady")
          : aiServicesI18n.translate(locale, "currentlyUsing", {
              name: automatic.displayName,
            }),
    },
    ...view.services
      .filter((service) => service.tasks.includes(row.task))
      .map((service) => ({
        key: serviceKey(service),
        title: service.displayName,
        description: serviceDescription(service, locale),
      })),
    {
      key: OFF_KEY,
      title: aiServicesI18n.translate(locale, "off"),
      description: row.offDescription,
    },
  ];
}

function selectionFromKey(
  view: SystemAiServicesResponse,
  key: string,
): AiServiceSelection | null {
  if (key === AUTOMATIC_KEY) return { mode: "automatic" };
  if (key === OFF_KEY) return { mode: "off" };
  const service = view.services.find(
    (candidate) => serviceKey(candidate) === key,
  );
  return service === undefined
    ? null
    : { mode: "service", pluginId: service.pluginId, serviceId: service.id };
}

function rowDescription(
  view: SystemAiServicesResponse,
  row: AiTaskRow,
  testResult: AiTaskTestResult | undefined,
  locale: string,
): string {
  const selection = view.selections[row.task];
  let current = "";
  if (selection.mode === "automatic") {
    const automatic = automaticServiceFor(view, row.task);
    current =
      automatic === null
        ? aiServicesI18n.translate(locale, "nothingReadyFallback")
        : aiServicesI18n.translate(locale, "usingService", {
            name: automatic.displayName,
          });
  } else if (selection.mode === "service") {
    const service = view.services.find(
      (candidate) =>
        candidate.id === selection.serviceId &&
        candidate.pluginId === selection.pluginId,
    );
    current =
      service === undefined
        ? aiServicesI18n.translate(locale, "pluginNotLoaded", {
            pluginId: selection.pluginId,
          })
        : service.status.ready
          ? ""
          : ` ${service.status.message}`;
  }
  const test =
    testResult === undefined
      ? ""
      : testResult.ok
        ? aiServicesI18n.translate(locale, "testOk", {
            text: testResult.text,
            name: testResult.displayName,
            ms: testResult.durationMs,
          })
        : aiServicesI18n.translate(locale, "testFailed", {
            message: testResult.message,
          });
  return `${row.hint}${current}${test}`;
}

export function AiServicesSettingsSection() {
  const { locale, t } = aiServicesI18n.useTranslate();
  const rows = buildAiTaskRows(locale);
  const queryClient = useQueryClient();
  const aiServicesQuery = useSystemAiServices();
  const [testResults, setTestResults] = useState<
    Partial<Record<AiTextTask, AiTaskTestResult>>
  >({});
  const select = useMutation({
    meta: { showErrorToast: false },
    mutationFn: (request: SetAiServiceSelectionRequest) =>
      sdk.system.setAiServiceSelection(request),
    onSuccess: (view) => {
      writeCachedAiServices(queryClient, view);
    },
    onError: (error) => {
      appToast.error(t("changeFailed"), {
        description: error instanceof Error ? error.message : undefined,
      });
    },
  });
  const test = useMutation({
    meta: { showErrorToast: false },
    mutationFn: (task: AiTextTask) => sdk.system.testAiService({ task }),
    onSuccess: (result, task) => {
      setTestResults((current) => ({ ...current, [task]: result }));
    },
    onError: (error, task) => {
      const message =
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : t("requestFailed");
      setTestResults((current) => ({
        ...current,
        [task]: { ok: false, message },
      }));
    },
  });

  const view = aiServicesQuery.data;
  return (
    <SettingsSection>
      <div className="space-y-5">
        {rows.map((row) => {
          if (view === undefined) {
            return (
              <ChoiceDropdownSetting
                key={row.task}
                anchor={row.anchor}
                label={row.label}
                description={row.hint}
                triggerAriaLabel={row.label}
                options={[]}
                selected={{ key: AUTOMATIC_KEY, title: t("loading") }}
                onSelect={() => undefined}
                disabled
              />
            );
          }
          const options = aiTaskOptions(view, row, locale);
          const key = selectionKey(view.selections[row.task]);
          const selected = options.find((option) => option.key === key) ?? {
            key,
            title: t("unavailablePlugin"),
          };
          const testTask = row.testTask;
          return (
            <ChoiceDropdownSetting
              key={row.task}
              anchor={row.anchor}
              label={row.label}
              description={rowDescription(
                view,
                row,
                testTask === null ? undefined : testResults[testTask],
                locale,
              )}
              triggerAriaLabel={row.label}
              options={options}
              selected={selected}
              disabled={select.isPending}
              onSelect={(nextKey) => {
                const selection = selectionFromKey(view, nextKey);
                if (selection === null) return;
                setTestResults((current) => {
                  if (testTask === null) return current;
                  const rest = { ...current };
                  delete rest[testTask];
                  return rest;
                });
                select.mutate({ task: row.task, selection });
              }}
            >
              {testTask === null ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("testAria", {
                    label:
                      locale === "en" ? row.label.toLowerCase() : row.label,
                  })}
                  disabled={test.isPending}
                  onClick={() => test.mutate(testTask)}
                >
                  {test.isPending && test.variables === testTask
                    ? t("testing")
                    : t("test")}
                </Button>
              )}
            </ChoiceDropdownSetting>
          );
        })}
      </div>
    </SettingsSection>
  );
}
