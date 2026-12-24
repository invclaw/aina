// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppCommandProvider } from "@/components/commands/AppCommandProvider";
import {
  resetPluginSlotStoreForTest,
  setPluginSlotRegistrations,
} from "@/lib/plugin-slots";
import {
  FollowUpPromptBox,
  type FollowUpSubmitMode,
} from "@/components/promptbox/FollowUpPromptBox";
import { composerDraftStore } from "@/test/fixtures/composer-draft";
import { makePluginRegistrationSet } from "@/test/fixtures/plugins";
import { createInertScrollPositionKeeper } from "@/test/scroll-position-keeper";
import { testTypeaheadConfig } from "@/test/fixtures/composer-search";

const mocks = vi.hoisted(() => {
  const values = {
    executionControls: vi.fn(),
    isCompactViewport: false,
    isPointerCoarse: false,
    scrollToBottom: vi.fn(),
    permissionModePicker: vi.fn(),
    voiceState: "idle" as "idle" | "recording" | "transcribing" | "error",
  };
  return Object.assign(values, {});
});

vi.mock("@/components/ui/bottom-anchored-scroll-body.js", () => ({
  useBottomAnchoredScroll: () => ({
    isAtBottom: false,
    scrollToBottom: mocks.scrollToBottom,
    scrollElementIntoView: vi.fn(),
    positionKeeper: createInertScrollPositionKeeper(),
    holdContentPosition: vi.fn(),
  }),
}));

vi.mock("@bb/shared-ui/hooks/use-compact-viewport", () => ({
  useIsCompactViewport: () => mocks.isCompactViewport,
}));

vi.mock("@bb/shared-ui/hooks/use-pointer-coarse", () => ({
  usePointerCoarse: () => mocks.isPointerCoarse,
  useCompactPointerCoarse: () => false,
}));

vi.mock("@/hooks/queries/system-queries", () => ({
  useSystemConfig: () => ({
    data: {
      keybindings: [
        {
          command: "composer.focus",
          desktopOnly: false,
          shortcut: {
            key: "c",
            mod: false,
            meta: true,
            control: false,
            alt: false,
            shift: true,
          },
          when: {
            all: ["mainSurface", "promptAvailable"],
            none: [],
          },
        },
      ],
    },
  }),
}));

vi.mock("@/components/promptbox/ComposerBox", async () => {
  const { ComposerCommand, ComposerCommandOwnerProvider } =
    await import("@/components/promptbox/composer-commands");
  const { useIsCompactViewport } =
    await import("@bb/shared-ui/hooks/use-compact-viewport");
  const { usePointerCoarse } =
    await import("@bb/shared-ui/hooks/use-pointer-coarse");
  function useBlursOnPointerSubmit(surface: "thread" | "new-thread") {
    const isCompactViewport = useIsCompactViewport();
    const isPointerCoarse = usePointerCoarse();
    return surface === "thread" && isCompactViewport && isPointerCoarse;
  }
  return {
    DEFAULT_COMPOSER_SCOPE: { kind: "new-thread", projectId: null },
    ComposerBox: function ComposerBox({
      surface,
      executionControls,
      destination,
      compact,
      onSubmit,
      onEscape,
      promptBoxRef,
      submission,
      suppressPluginComposerCustomizations,
      voice,
      onFocusCommand,
    }: {
      surface: "thread" | "new-thread";
      executionControls?: ReactNode;
      destination?: ReactNode;
      compact?: {
        when: "single-line";
        placeholder: string;
      };
      onSubmit: () => void;
      onEscape?: () => void;
      promptBoxRef?: {
        current: {
          focusEnd: () => void;
          voice: null;
        } | null;
      };
      submission?: {
        onModifierSubmit?: () => void;
        swapSubmitActions?: boolean;
        showModifierSubmitAction?: boolean;
        title?: string;
      };
      suppressPluginComposerCustomizations?: boolean;
      voice?: { state: "idle" | "recording" | "transcribing" | "error" };
      onFocusCommand?: () => void;
    }) {
      const blurOnPointerSubmit = useBlursOnPointerSubmit(surface);
      return (
        <>
          <ComposerCommandOwnerProvider value={() => true}>
            {onFocusCommand ? (
              <ComposerCommand command="composer.focus" run={onFocusCommand} />
            ) : null}
          </ComposerCommandOwnerProvider>
          <div
            data-testid="prompt-box"
            data-compact={String(compact !== undefined)}
            data-compact-when={compact?.when}
            data-voice-state={voice?.state}
            data-plugin-customizations-suppressed={
              suppressPluginComposerCustomizations ? "true" : "false"
            }
          >
            {destination}
            {executionControls}
            <input
              aria-label="Follow-up prompt"
              ref={(node) => {
                if (!promptBoxRef) return;
                promptBoxRef.current = node
                  ? {
                      voice: null,
                      focusEnd: () => {
                        node.focus();
                        node.setSelectionRange(
                          node.value.length,
                          node.value.length,
                        );
                      },
                    }
                  : null;
              }}
            />
            {compact !== undefined ? <span>{compact.placeholder}</span> : null}
            <button
              type="button"
              onClick={(event) => {
                if (submission?.swapSubmitActions) {
                  submission.onModifierSubmit?.();
                } else {
                  onSubmit();
                }
                if (
                  blurOnPointerSubmit &&
                  event.detail > 0 &&
                  document.activeElement instanceof HTMLElement
                ) {
                  document.activeElement.blur();
                }
              }}
            >
              Submit
            </button>
            <button
              type="button"
              title={submission?.title}
              data-show-modifier-action={submission?.showModifierSubmitAction}
              onClick={
                submission?.swapSubmitActions
                  ? onSubmit
                  : submission?.onModifierSubmit
              }
            >
              Modifier submit
            </button>
            {onEscape ? (
              <button type="button" onClick={onEscape}>
                Escape
              </button>
            ) : null}
          </div>
        </>
      );
    },
  };
});

vi.mock("@/components/promptbox/usePromptVoice", () => ({
  usePromptVoice: () => ({
    state: mocks.voiceState,
    isSupported: false,
    levels: null,
    start: vi.fn(),
    stop: vi.fn(),
    cancel: vi.fn(),
  }),
}));

vi.mock("@/components/promptbox/ExecutionControls", () => ({
  ExecutionControls: (props: { disabled?: boolean }) => {
    mocks.executionControls(props);
    return null;
  },
}));

vi.mock("@/components/pickers/PermissionModePicker", () => ({
  PermissionModePicker: (props: {
    disabled?: boolean;
    showChevronWhenDisabled?: boolean;
  }) => {
    mocks.permissionModePicker(props);
    return props.disabled ? (
      <button type="button" disabled>
        Permission mode
      </button>
    ) : null;
  },
}));

vi.mock("@/views/thread-detail/ThreadTimelineScrollToBottomButton", () => ({
  ThreadTimelineScrollToBottomButton: () => null,
}));

vi.mock("@/components/thread/timeline", () => ({
  ThreadContextWindowIndicator: () => null,
}));

function createFollowUpPromptBoxProps(
  submitMode: FollowUpSubmitMode,
): Parameters<typeof FollowUpPromptBox>[0] {
  return {
    attachments: {
      projectId: "proj_test",
      isAttaching: false,
      error: null,
      onAttachFiles: vi.fn(),
      onUpdate: vi.fn(),
    },
    stack: null,
    composer: {
      history: {
        entries: [],
        onSelectEntry: vi.fn(),
      },
      isFollowUpSubmitting: false,
      draft: composerDraftStore("Follow up"),
      onModifierSubmit: vi.fn(),
      onSubmit: vi.fn(),
      compactPromptPlaceholder: "Ask a follow-up",
      promptPlaceholder: "Ask for a follow-up",
      canModifierSubmit: true,
      steerActiveThreadOnEnter: false,
      submitMode,
      threadRuntimeDisplayStatus:
        submitMode.kind === "queue" ? "active" : "idle",
    },
    environmentSummary: null,
    contextWindowUsage: null,
    execution: {
      provider: {
        selectedId: "codex",
      },
      model: {
        selected: "gpt-5",
        options: [],
        moreOptions: [],
        isLoading: false,
        loadFailed: false,
        onChange: vi.fn(),
      },
      reasoning: {
        value: "medium",
        options: [],
        isLoading: false,
        onChange: vi.fn(),
      },
    },
    permission: {
      value: "accept-edits",
      options: [{ value: "accept-edits", label: "Accept Edits" }],
      onChange: vi.fn(),
      supported: true,
    },
    typeahead: testTypeaheadConfig(),
  };
}

afterEach(() => {
  cleanup();
  resetPluginSlotStoreForTest();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  mocks.isCompactViewport = false;
  mocks.isPointerCoarse = false;
  mocks.voiceState = "idle";
});

describe("FollowUpPromptBox", () => {
  it("keeps plugin banners above the composer", () => {
    setPluginSlotRegistrations(
      "measured-banner",
      makePluginRegistrationSet({
        composerCustomizations: [
          {
            id: "measured",
            banners: [
              {
                id: "banner",
                component: () => <div>Expandable plugin banner</div>,
              },
            ],
          },
        ],
        pendingInteractions: [],
        sidebarFooterActions: [],
        fileOpeners: [],
      }),
    );
    const draft = { text: "Follow up", mentions: [], attachments: [] };
    const props = createFollowUpPromptBoxProps({ kind: "ready" });
    render(
      <FollowUpPromptBox
        {...props}
        stack={<></>}
        pluginComposerHost={{
          scope: {
            kind: "thread",
            threadId: "thr_test",
            projectId: "proj_test",
            environmentId: null,
          },
          textEffectKey: "thread:thr_test",
          getCurrent: () => draft,
          subscribeDraft: () => () => {},
          setDraft: vi.fn(),
          focus: vi.fn(),
        }}
        pluginComposerScope={{
          kind: "thread",
          threadId: "thr_test",
          projectId: "proj_test",
          environmentId: null,
        }}
      />,
    );
    expect(screen.getByText("Expandable plugin banner")).toBeTruthy();
  });
  it("does not mount plugin banners for a retained inactive composer without a real scope", () => {
    setPluginSlotRegistrations(
      "inactive-banner",
      makePluginRegistrationSet({
        composerCustomizations: [
          {
            id: "inactive",
            banners: [
              {
                id: "banner",
                component: () => (
                  <div data-testid="inactive-plugin-banner">Plugin banner</div>
                ),
              },
            ],
          },
        ],
        pendingInteractions: [],
        sidebarFooterActions: [],
        fileOpeners: [],
      }),
    );

    render(
      <FollowUpPromptBox
        {...createFollowUpPromptBoxProps({ kind: "ready" })}
        stack={<div data-testid="retained-native-stack">Queued messages</div>}
        pluginComposerHost={null}
        pluginComposerScope={null}
        suppressPluginComposerCustomizations
      />,
    );

    expect(screen.getByTestId("retained-native-stack")).toBeTruthy();
    expect(screen.queryByTestId("inactive-plugin-banner")).toBeNull();
  });

  it("does not mount plugin banners when the thread has no composer", () => {
    setPluginSlotRegistrations(
      "hidden-composer-banner",
      makePluginRegistrationSet({
        composerCustomizations: [
          {
            id: "hidden-composer",
            banners: [
              {
                id: "banner",
                component: () => (
                  <div data-testid="hidden-composer-plugin-banner">
                    Plugin banner
                  </div>
                ),
              },
            ],
          },
        ],
        pendingInteractions: [],
        sidebarFooterActions: [],
        fileOpeners: [],
      }),
    );
    const draft = { text: "", mentions: [], attachments: [] };

    render(
      <FollowUpPromptBox
        {...createFollowUpPromptBoxProps({ kind: "ready" })}
        composer={null}
        stack={<div data-testid="archived-notice">Thread is archived</div>}
        pluginComposerHost={{
          scope: {
            kind: "thread",
            threadId: "thr_test",
            projectId: "proj_test",
            environmentId: null,
          },
          textEffectKey: "thread:thr_test",
          getCurrent: () => draft,
          subscribeDraft: () => () => {},
          setDraft: vi.fn(),
          focus: vi.fn(),
        }}
        pluginComposerScope={{
          kind: "thread",
          threadId: "thr_test",
          projectId: "proj_test",
          environmentId: null,
        }}
      />,
    );

    expect(screen.getByTestId("archived-notice")).toBeTruthy();
    expect(screen.queryByTestId("hidden-composer-plugin-banner")).toBeNull();
  });

  it("keeps the bottom composer mounted when its stack changes", () => {
    const props = createFollowUpPromptBoxProps({ kind: "ready" });

    const { container, rerender } = render(<FollowUpPromptBox {...props} />);
    const promptBox = screen.getByTestId("prompt-box");
    const input = screen.getByLabelText<HTMLInputElement>("Follow-up prompt");
    input.value = "Uncommitted editor state";
    input.focus();
    input.setSelectionRange(0, 0);

    expect(
      container
        .querySelector("[data-follow-up-composer-anchor]")
        ?.querySelector('[data-testid="prompt-box"]'),
    ).toBe(promptBox);

    rerender(
      <FollowUpPromptBox
        {...props}
        stack={<div data-testid="new-stack-item">Queue</div>}
      />,
    );

    expect(screen.getByTestId("new-stack-item")).toBeTruthy();
    expect(screen.getAllByTestId("prompt-box")).toHaveLength(1);
    expect(screen.getByLabelText("Follow-up prompt")).toBe(input);
    expect(input.value).toBe("Uncommitted editor state");
    fireEvent.click(screen.getByText("Submit"));
    expect(props.composer?.onSubmit).toHaveBeenCalledOnce();
  });

  it("keeps the editor mounted and hidden while a pending interaction takes its place", () => {
    const props = createFollowUpPromptBoxProps({ kind: "ready" });
    const { container, rerender } = render(<FollowUpPromptBox {...props} />);
    const promptBox = screen.getByTestId("prompt-box");
    const input = screen.getByLabelText<HTMLInputElement>("Follow-up prompt");
    input.value = "Draft typed before the approval";
    const composerShell = container.querySelector<HTMLElement>(
      "[data-follow-up-composer]",
    );
    expect(composerShell?.hidden).toBe(false);

    rerender(
      <FollowUpPromptBox
        {...props}
        composer={{
          ...props.composer!,
          submitMode: { kind: "blocked", reason: "pending-interaction" },
        }}
        stack={<div data-testid="pending-stack">Plan mode</div>}
        pendingInteraction={
          <div data-testid="pending-interaction">Allow file write?</div>
        }
      />,
    );

    expect(screen.getByTestId("prompt-box")).toBe(promptBox);
    expect(screen.getByLabelText("Follow-up prompt")).toBe(input);
    expect(input.value).toBe("Draft typed before the approval");
    expect(composerShell?.hidden).toBe(true);
    const interaction = screen.getByTestId("pending-interaction");
    const stackItem = screen.getByTestId("pending-stack");
    expect(
      stackItem.compareDocumentPosition(interaction) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      interaction.compareDocumentPosition(promptBox) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    rerender(<FollowUpPromptBox {...props} />);

    expect(screen.getByTestId("prompt-box")).toBe(promptBox);
    expect(screen.getByLabelText("Follow-up prompt")).toBe(input);
    expect(composerShell?.hidden).toBe(false);
    expect(screen.queryByTestId("pending-interaction")).toBeNull();
  });

  it.each([false, true])(
    "keeps exit handoff available without replacing the editor (compact viewport: %s)",
    (isCompactViewport) => {
      mocks.isCompactViewport = isCompactViewport;
      const props = createFollowUpPromptBoxProps({ kind: "ready" });
      const handoff = {
        sourceProviderId: "codex",
        active: false,
        onStart: vi.fn(),
        onExit: vi.fn(),
        onSelect: vi.fn(),
      };
      props.execution.handoff = handoff;
      const { rerender } = render(<FollowUpPromptBox {...props} />);
      const editor = screen.getByLabelText("Follow-up prompt");
      expect(screen.queryByRole("button", { name: "Exit handoff" })).toBeNull();

      rerender(
        <FollowUpPromptBox
          {...props}
          execution={{
            ...props.execution,
            handoff: { ...handoff, active: true },
          }}
        />,
      );
      expect(screen.getByLabelText("Follow-up prompt")).toBe(editor);
      expect(screen.getByText("Handoff to new thread")).not.toBeNull();
      const exit = screen.getByRole("button", { name: "Exit handoff" });
      expect(exit.textContent).toBe("");
      fireEvent.click(exit);
      expect(handoff.onExit).toHaveBeenCalledOnce();

      rerender(<FollowUpPromptBox {...props} />);
      expect(screen.queryByRole("button", { name: "Exit handoff" })).toBeNull();
      expect(screen.getByLabelText("Follow-up prompt")).toBe(editor);
    },
  );

  it.each([
    {
      setting: false,
      primaryAction: "queue",
      modifierAction: "steer",
    },
    {
      setting: true,
      primaryAction: "steer",
      modifierAction: "queue",
    },
  ] as const)(
    "routes Enter/click to $primaryAction and Command+Enter to $modifierAction when steer-on-Enter is $setting",
    ({ setting, primaryAction, modifierAction }) => {
      const props = createFollowUpPromptBoxProps({
        kind: "queue",
        onStop: vi.fn(),
      });
      if (!props.composer) {
        throw new Error("Expected follow-up composer props");
      }
      props.composer.steerActiveThreadOnEnter = setting;
      render(<FollowUpPromptBox {...props} />);

      fireEvent.click(screen.getByText("Submit"));
      const expectedPrimary =
        primaryAction === "queue"
          ? props.composer.onSubmit
          : props.composer.onModifierSubmit;
      const expectedModifier =
        modifierAction === "queue"
          ? props.composer.onSubmit
          : props.composer.onModifierSubmit;
      expect(expectedPrimary).toHaveBeenCalledOnce();
      expect(expectedModifier).not.toHaveBeenCalled();
      expect(mocks.scrollToBottom).toHaveBeenCalledTimes(
        primaryAction === "steer" ? 1 : 0,
      );

      fireEvent.click(screen.getByText("Modifier submit"));
      expect(expectedModifier).toHaveBeenCalledOnce();
      expect(mocks.scrollToBottom).toHaveBeenCalledOnce();
      expect(
        screen
          .getByText("Modifier submit")
          .getAttribute("data-show-modifier-action"),
      ).toBe("true");
    },
  );

  it("disables the permission picker while plan mode is active", () => {
    const props = createFollowUpPromptBoxProps({
      kind: "queue",
      onStop: vi.fn(),
    });

    render(
      <FollowUpPromptBox
        {...props}
        activePromptMode={{
          mode: "plan",
          providerId: "codex",
          prompt: "inspect the failing test",
        }}
      />,
    );

    expect(mocks.permissionModePicker).toHaveBeenCalledWith(
      expect.objectContaining({
        disabled: true,
        showChevronWhenDisabled: true,
      }),
    );
  });

  it("can lock permission without disabling execution controls", () => {
    const props = createFollowUpPromptBoxProps({ kind: "ready" });

    render(<FollowUpPromptBox {...props} permissionReadOnly />);

    expect(mocks.executionControls).toHaveBeenCalledWith(
      expect.objectContaining({
        disabled: false,
      }),
    );
    expect(mocks.permissionModePicker).toHaveBeenCalledWith(
      expect.objectContaining({
        disabled: true,
      }),
    );
  });

  it("shows the full editor immediately for message edits on mobile", () => {
    mocks.isCompactViewport = true;
    vi.useFakeTimers();

    try {
      const props = createFollowUpPromptBoxProps({ kind: "ready" });
      render(<FollowUpPromptBox {...props} preferExpanded />);
      const promptBox = screen.getByTestId("prompt-box");
      const input = screen.getByRole("textbox", { name: "Follow-up prompt" });

      expect(promptBox.getAttribute("data-compact")).toBe("false");
      act(() => {
        input.focus();
        input.blur();
        vi.advanceTimersByTime(20);
      });
      expect(promptBox.getAttribute("data-compact")).toBe("false");
      expect(
        promptBox.closest("[data-follow-up-composer-expanded]"),
      ).not.toBeNull();
      expect(screen.queryByText("Ask a follow-up")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("toggles focus without changing the layout with the composer shortcut", () => {
    const props = createFollowUpPromptBoxProps({ kind: "ready" });
    render(
      <AppCommandProvider>
        <FollowUpPromptBox {...props} />
      </AppCommandProvider>,
    );
    const input = screen.getByRole("textbox", { name: "Follow-up prompt" });

    act(() => input.focus());
    fireEvent.keyDown(input, { key: "c", metaKey: true, shiftKey: true });

    expect(document.activeElement).not.toBe(input);
    expect(screen.getByTestId("prompt-box").getAttribute("data-compact")).toBe(
      "true",
    );
    expect(screen.getByText("Ask a follow-up")).toBeTruthy();

    fireEvent.keyDown(window, { key: "c", metaKey: true, shiftKey: true });

    expect(document.activeElement).toBe(input);
    expect(screen.getByTestId("prompt-box").getAttribute("data-compact")).toBe(
      "true",
    );
    expect(screen.getByText("Ask a follow-up")).toBeTruthy();
  });

  it("keeps the composer mounted across compact breakpoint changes", () => {
    const props = createFollowUpPromptBoxProps({ kind: "ready" });
    const { rerender } = render(<FollowUpPromptBox {...props} />);
    const initialPromptBox = screen.getByTestId("prompt-box");

    mocks.isCompactViewport = true;
    rerender(<FollowUpPromptBox {...props} focusEndKey="mobile" />);

    expect(screen.getByTestId("prompt-box")).toBe(initialPromptBox);
  });
});
