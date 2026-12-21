// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setPreferredLocale } from "@/hooks/useAppLocale";
import { useNamespaceI18n } from "@/lib/i18n/create-namespace";
import { onboardingI18n } from "@/lib/i18n/onboarding-messages";
import {
  getOnboardingStepCopy,
  type OnboardingStepId,
} from "./onboarding-model";
import { AgentStep, OnboardingLayout } from "./OnboardingViews";

function TestOnboardingHarness() {
  const [step, setStep] = useState<OnboardingStepId>("agent");
  const { t } = useNamespaceI18n(onboardingI18n);
  const copy = getOnboardingStepCopy(step, t);
  const noop = () => undefined;

  return (
    <OnboardingLayout
      step={step}
      title={copy.title}
      description={copy.description}
      primaryLabel={copy.primaryLabel}
      onPrimary={() => {
        if (step === "agent") setStep("projects");
      }}
      onBack={step === "projects" ? () => setStep("agent") : undefined}
      onSelectStep={setStep}
    >
      {step === "agent" ? (
        <AgentStep
          machineName="Test Mac"
          agents={[
            {
              id: "claude-code",
              name: "Claude Code",
              provider: { id: "claude-code", logoUrl: null },
              state: { status: "ready", detail: "dev@example.com · Max" },
            },
            {
              id: "codex",
              name: "Codex",
              provider: { id: "codex", logoUrl: null },
              state: {
                status: "signIn",
                reason: "signedOut",
                canSignIn: true,
              },
            },
          ]}
          loadFailed={null}
          onRecheck={noop}
          onSignIn={noop}
          onInstall={noop}
          onCancelSignIn={noop}
          onRetryCheck={noop}
        />
      ) : (
        <div>Projects step body</div>
      )}
    </OnboardingLayout>
  );
}

function selectLanguageFromDropdown(nativeLabel: string): void {
  const trigger = screen.getByTestId("onboarding-step1-language-dropdown");
  fireEvent.keyDown(trigger, { key: "Enter" });
  const item = screen.getByRole("menuitem", { name: nativeLabel });
  fireEvent.click(item);
}

describe("Onboarding dynamic i18n dropdown switching", () => {
  beforeEach(() => {
    act(() => {
      setPreferredLocale("en");
    });
  });

  afterEach(() => {
    act(() => {
      setPreferredLocale("en");
    });
    window.localStorage.clear();
    cleanup();
  });

  it("renders a dropdown on Step 1 and dynamically switches across English, Simplified Chinese, and Traditional Chinese", async () => {
    render(<TestOnboardingHarness />);

    expect(screen.getByTestId("onboarding-step1-language-bar")).not.toBeNull();
    expect(
      screen.getByTestId("onboarding-step1-language-dropdown"),
    ).not.toBeNull();
    expect(
      screen.queryByTestId("onboarding-header-language-button"),
    ).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Connect a coding agent",
    );

    selectLanguageFromDropdown("简体中文");

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "连接编程 Agent",
      );
    });
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(screen.getByText("在 Test Mac 上")).not.toBeNull();

    selectLanguageFromDropdown("繁體中文");

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "連接程式設計 Agent",
      );
    });
    expect(document.documentElement.lang).toBe("zh-TW");
    expect(screen.getByText("於 Test Mac")).not.toBeNull();
    expect(screen.getByRole("button", { name: /繼續/u })).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /繼續/u }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "新增你的專案",
    );
    expect(screen.queryByTestId("onboarding-step1-language-bar")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /上一步/u }));
    selectLanguageFromDropdown("English");

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "Connect a coding agent",
      );
    });
    expect(document.documentElement.lang).toBe("en");
  });
});
