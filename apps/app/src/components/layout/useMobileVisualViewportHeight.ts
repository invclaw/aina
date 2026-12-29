import { useEffect } from "react";

type AppShellElement = HTMLDivElement;

export const SHELL_SAFE_AREA_BOTTOM_PROPERTY = "--bb-safe-area-bottom";

export const SHELL_TOP_PROPERTY = "--bb-shell-top";

export const KEYBOARD_OPEN_MIN_SHRINK_PX = 80;

const RESUME_SETTLE_MS = 500;

function getVisualViewportPageTop(visualViewport: VisualViewport) {
  return Math.round(window.scrollY + visualViewport.offsetTop);
}

export function isKeyboardFocusTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement)
  );
}

function mayOwnKeyboard(element: Element | null): boolean {
  let focused = element;
  while (focused?.shadowRoot?.activeElement) {
    focused = focused.shadowRoot.activeElement;
  }
  return focused instanceof HTMLIFrameElement || isKeyboardFocusTarget(focused);
}

function attachMobileVisualViewportHeight(
  shell: AppShellElement,
  restoreImmediatelyOnKeyboardDismissal: boolean,
): (() => void) | undefined {
  const visualViewport = window.visualViewport;
  if (!visualViewport) return undefined;
  const viewportStyleRoot = shell.ownerDocument.body;

  let animationFrame: number | null = null;
  let resumeSettleTimer: number | null = null;
  let appliedOverride: { top: number; height: number } | null = null;
  let shellContainingBlockHeight = 0;
  let shellContainingBlockHeightStale = true;
  let viewportHeightBeforeKeyboard: number | null = null;
  let appliedKeyboardInset = false;
  const setKeyboardInset = (open: boolean) => {
    if (open === appliedKeyboardInset) return;
    appliedKeyboardInset = open;
    if (open) {
      viewportStyleRoot.style.setProperty(
        SHELL_SAFE_AREA_BOTTOM_PROPERTY,
        "0px",
      );
    } else {
      viewportStyleRoot.style.removeProperty(SHELL_SAFE_AREA_BOTTOM_PROPERTY);
    }
  };
  const updateKeyboardInset = () => {
    if (
      viewportHeightBeforeKeyboard === null ||
      !isKeyboardFocusTarget(document.activeElement)
    ) {
      setKeyboardInset(false);
      return;
    }
    setKeyboardInset(
      viewportHeightBeforeKeyboard - visualViewport.height >=
        KEYBOARD_OPEN_MIN_SHRINK_PX,
    );
  };
  const clearViewportOverride = () => {
    if (appliedOverride === null) return;
    appliedOverride = null;
    shell.style.removeProperty("top");
    shell.style.removeProperty("height");
    viewportStyleRoot.style.removeProperty(SHELL_TOP_PROPERTY);
    viewportStyleRoot.style.removeProperty("--bb-shell-height");
  };
  const updateHeight = () => {
    animationFrame = null;
    updateKeyboardInset();
    if (visualViewport.scale !== 1) {
      clearViewportOverride();
      return;
    }

    const visualViewportHeight = Math.round(visualViewport.height);
    if (shellContainingBlockHeightStale) {
      shellContainingBlockHeight = document.body.clientHeight;
      shellContainingBlockHeightStale = false;
    }
    const hasVisualViewportPan =
      visualViewport.offsetTop > 1 || window.scrollY > 0;
    const isStaleKeyboardHeight =
      restoreImmediatelyOnKeyboardDismissal &&
      shellContainingBlockHeight - visualViewportHeight >=
        KEYBOARD_OPEN_MIN_SHRINK_PX &&
      !mayOwnKeyboard(document.activeElement);
    if (isStaleKeyboardHeight) {
      if (hasVisualViewportPan) window.scrollTo(0, 0);
      clearViewportOverride();
      return;
    }
    if (
      Math.abs(shellContainingBlockHeight - visualViewportHeight) <= 1 &&
      !hasVisualViewportPan
    ) {
      clearViewportOverride();
      return;
    }

    if (hasVisualViewportPan) {
      window.scrollTo(0, 0);
    }
    const shellTop = getVisualViewportPageTop(visualViewport);
    const previousOverride = appliedOverride;
    if (
      previousOverride !== null &&
      previousOverride.top === shellTop &&
      previousOverride.height === visualViewportHeight
    ) {
      return;
    }
    appliedOverride = { top: shellTop, height: visualViewportHeight };
    if (previousOverride === null || previousOverride.top !== shellTop) {
      shell.style.top = `${shellTop}px`;
      viewportStyleRoot.style.setProperty(SHELL_TOP_PROPERTY, `${shellTop}px`);
    }
    if (
      previousOverride === null ||
      previousOverride.height !== visualViewportHeight
    ) {
      shell.style.height = `${visualViewportHeight}px`;
      viewportStyleRoot.style.setProperty(
        "--bb-shell-height",
        `${visualViewportHeight}px`,
      );
    }
    if (hasVisualViewportPan) {
      scheduleUpdate();
    }
  };
  const scheduleUpdate = () => {
    if (animationFrame !== null) return;
    animationFrame = window.requestAnimationFrame(updateHeight);
  };
  const syncViewportImmediately = () => {
    if (animationFrame !== null) {
      window.cancelAnimationFrame(animationFrame);
      animationFrame = null;
    }
    updateHeight();
  };
  const scheduleContainingBlockUpdate = () => {
    shellContainingBlockHeightStale = true;
    scheduleUpdate();
  };
  const handleResume = () => {
    if (document.visibilityState !== "visible") return;
    scheduleContainingBlockUpdate();
    if (resumeSettleTimer !== null) window.clearTimeout(resumeSettleTimer);
    resumeSettleTimer = window.setTimeout(() => {
      resumeSettleTimer = null;
      scheduleContainingBlockUpdate();
    }, RESUME_SETTLE_MS);
  };
  const handleViewportPanEvent = () => {
    if (
      appliedOverride === null &&
      !isKeyboardFocusTarget(document.activeElement)
    ) {
      return;
    }
    syncViewportImmediately();
  };

  const handleFocusOut = (event: FocusEvent) => {
    if (!isKeyboardFocusTarget(event.target)) return;
    if (isKeyboardFocusTarget(event.relatedTarget)) return;
    viewportHeightBeforeKeyboard = null;
    setKeyboardInset(false);
    if (!restoreImmediatelyOnKeyboardDismissal) return;
    if (animationFrame !== null) {
      window.cancelAnimationFrame(animationFrame);
      animationFrame = null;
    }
    if (visualViewport.offsetTop > 1 || window.scrollY > 0) {
      window.scrollTo(0, 0);
    }
    clearViewportOverride();
  };
  const handleFocusIn = (event: FocusEvent) => {
    if (!isKeyboardFocusTarget(event.target)) return;
    viewportHeightBeforeKeyboard ??= visualViewport.height;
    scheduleContainingBlockUpdate();
  };

  updateHeight();
  visualViewport.addEventListener("resize", syncViewportImmediately);
  visualViewport.addEventListener("scroll", handleViewportPanEvent);
  window.addEventListener("scroll", handleViewportPanEvent, { passive: true });
  window.addEventListener("resize", scheduleContainingBlockUpdate);
  window.addEventListener("orientationchange", scheduleContainingBlockUpdate);
  document.addEventListener("focusout", handleFocusOut);
  document.addEventListener("focusin", handleFocusIn);
  document.addEventListener("visibilitychange", handleResume);
  window.addEventListener("pageshow", handleResume);

  return () => {
    visualViewport.removeEventListener("resize", syncViewportImmediately);
    visualViewport.removeEventListener("scroll", handleViewportPanEvent);
    window.removeEventListener("scroll", handleViewportPanEvent);
    window.removeEventListener("resize", scheduleContainingBlockUpdate);
    window.removeEventListener(
      "orientationchange",
      scheduleContainingBlockUpdate,
    );
    document.removeEventListener("focusout", handleFocusOut);
    document.removeEventListener("focusin", handleFocusIn);
    document.removeEventListener("visibilitychange", handleResume);
    window.removeEventListener("pageshow", handleResume);
    if (resumeSettleTimer !== null) window.clearTimeout(resumeSettleTimer);
    if (animationFrame !== null) {
      window.cancelAnimationFrame(animationFrame);
    }
    setKeyboardInset(false);
    clearViewportOverride();
  };
}

export function useMobileVisualViewportHeight(
  shell: AppShellElement | null,
  restoreImmediatelyOnKeyboardDismissal: boolean,
) {
  useEffect(() => {
    if (!shell) return;
    return attachMobileVisualViewportHeight(
      shell,
      restoreImmediatelyOnKeyboardDismissal,
    );
  }, [restoreImmediatelyOnKeyboardDismissal, shell]);
}
