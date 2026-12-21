// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderTabStrip } from "./ProviderTabStrip";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubScrollMetrics(
  viewport: HTMLElement,
  {
    clientWidth,
    scrollWidth,
    initialScrollLeft = 0,
  }: {
    clientWidth: number;
    scrollWidth: number;
    initialScrollLeft?: number;
  },
) {
  let scrollLeft = initialScrollLeft;
  const maxScrollLeft = Math.max(0, scrollWidth - clientWidth);
  Object.defineProperties(viewport, {
    clientWidth: { configurable: true, get: () => clientWidth },
    scrollWidth: { configurable: true, get: () => scrollWidth },
    scrollLeft: {
      configurable: true,
      get: () => scrollLeft,
      set: (value: number) => {
        scrollLeft = Math.min(maxScrollLeft, Math.max(0, value));
      },
    },
  });
  return {
    getScrollLeft: () => scrollLeft,
  };
}

function stubTabOffset(
  tab: HTMLElement,
  { offsetLeft, offsetWidth }: { offsetLeft: number; offsetWidth: number },
) {
  Object.defineProperties(tab, {
    offsetLeft: { configurable: true, value: offsetLeft },
    offsetWidth: { configurable: true, value: offsetWidth },
  });
}

function dispatchPointer(
  target: Document | Element | Node | Window,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  {
    button = 0,
    buttons = 0,
    clientX = 0,
    pointerId = 1,
    pointerType = "mouse",
  }: {
    button?: number;
    buttons?: number;
    clientX?: number;
    pointerId?: number;
    pointerType?: string;
  },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
    buttons,
    clientX,
  });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(target, event);
  return event;
}

describe("ProviderTabStrip", () => {
  it("hides the native scrollbar and shows overflow controls only when providers overflow", () => {
    let resizeCallback: ResizeObserverCallback | undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          resizeCallback = callback;
        }
        observe() {}
        disconnect() {}
      },
    );

    const { container } = render(
      <ProviderTabStrip
        ariaLabel="Providers"
        scrollLeftLabel="Scroll providers left"
        scrollRightLabel="Scroll providers right"
        activeKey="p1"
        itemCount={3}
      >
        <button type="button" aria-pressed="true">
          P1
        </button>
        <button type="button" aria-pressed="false">
          P2
        </button>
        <button type="button" aria-pressed="false">
          P3
        </button>
      </ProviderTabStrip>,
    );

    const viewport = screen.getByRole("group", { name: "Providers" });
    expect(viewport.classList.contains("no-scrollbar")).toBe(true);
    expect(viewport.classList.contains("overflow-x-auto")).toBe(true);
    expect(viewport.classList.contains("overflow-y-hidden")).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Scroll providers left" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Scroll providers right" }),
    ).toBeNull();

    stubScrollMetrics(viewport, { clientWidth: 160, scrollWidth: 360 });
    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });

    const leftFade = container.querySelector("[data-overflow-fade='left']");
    const rightFade = container.querySelector("[data-overflow-fade='right']");
    expect(leftFade?.classList.contains("opacity-0")).toBe(true);
    expect(rightFade?.classList.contains("opacity-100")).toBe(true);

    const rightButton = screen.getByRole("button", {
      name: "Scroll providers right",
    });
    const leftButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Scroll providers left"]',
    );
    expect(leftButton?.getAttribute("aria-hidden")).toBe("true");
    expect(leftButton?.tabIndex).toBe(-1);
    expect(rightButton.getAttribute("aria-hidden")).toBe("false");
    expect(rightButton.tabIndex).toBe(0);

    const scrollBy = vi.fn();
    Object.defineProperty(viewport, "scrollBy", {
      configurable: true,
      value: scrollBy,
    });
    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    rightButton.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);

    fireEvent.click(rightButton);
    expect(scrollBy).toHaveBeenCalledWith({ left: 96, behavior: "smooth" });

    rightButton.focus();
    expect(document.activeElement).toBe(rightButton);
    viewport.scrollLeft = 200;
    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });
    expect(rightButton.getAttribute("aria-hidden")).toBe("true");
    expect(leftButton?.getAttribute("aria-hidden")).toBe("false");
    expect(document.activeElement).toBe(leftButton);
    expect(leftButton?.className).toContain("focus-visible:ring-1");

    stubScrollMetrics(viewport, { clientWidth: 400, scrollWidth: 360 });
    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });
    expect(
      screen.queryByRole("button", { name: "Scroll providers left" }),
    ).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "P1" }),
    );
  });

  it("scrolls horizontally on mouse drag and suppresses accidental tab clicks", () => {
    const onSelect = vi.fn();
    render(
      <ProviderTabStrip
        ariaLabel="Providers"
        scrollLeftLabel="Scroll providers left"
        scrollRightLabel="Scroll providers right"
        activeKey="p1"
        itemCount={3}
      >
        <button
          type="button"
          aria-pressed="true"
          onClick={() => onSelect("p1")}
        >
          P1
        </button>
        <button
          type="button"
          aria-pressed="false"
          onClick={() => onSelect("p2")}
        >
          P2
        </button>
        <button
          type="button"
          aria-pressed="false"
          onClick={() => onSelect("p3")}
        >
          P3
        </button>
      </ProviderTabStrip>,
    );

    const viewport = screen.getByRole("group", { name: "Providers" });
    stubScrollMetrics(viewport, { clientWidth: 160, scrollWidth: 360 });
    const tab2 = screen.getByRole("button", { name: "P2" });

    dispatchPointer(tab2, "pointerdown", {
      button: 0,
      buttons: 1,
      clientX: 100,
      pointerId: 1,
      pointerType: "mouse",
    });
    dispatchPointer(window, "pointermove", {
      buttons: 1,
      clientX: 98,
      pointerId: 1,
      pointerType: "mouse",
    });
    dispatchPointer(window, "pointerup", {
      pointerId: 1,
      pointerType: "mouse",
    });
    fireEvent.click(tab2);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("p2");
    expect(viewport.scrollLeft).toBe(0);

    dispatchPointer(tab2, "pointerdown", {
      button: 0,
      buttons: 1,
      clientX: 120,
      pointerId: 2,
      pointerType: "mouse",
    });
    dispatchPointer(window, "pointermove", {
      buttons: 1,
      clientX: 40,
      pointerId: 2,
      pointerType: "mouse",
    });
    expect(viewport.scrollLeft).toBe(80);
    expect(viewport.classList.contains("cursor-grabbing")).toBe(true);

    dispatchPointer(window, "pointerup", {
      pointerId: 2,
      pointerType: "mouse",
    });
    expect(viewport.classList.contains("cursor-grabbing")).toBe(false);

    fireEvent.click(tab2);
    expect(onSelect).toHaveBeenCalledTimes(1);

    fireEvent.click(tab2);
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it("leaves touch gestures to native horizontal scrolling", () => {
    render(
      <ProviderTabStrip
        ariaLabel="Providers"
        scrollLeftLabel="Scroll providers left"
        scrollRightLabel="Scroll providers right"
        activeKey="p1"
        itemCount={2}
      >
        <button type="button" aria-pressed="true">
          P1
        </button>
        <button type="button" aria-pressed="false">
          P2
        </button>
      </ProviderTabStrip>,
    );

    const viewport = screen.getByRole("group", { name: "Providers" });
    stubScrollMetrics(viewport, { clientWidth: 160, scrollWidth: 360 });

    dispatchPointer(viewport, "pointerdown", {
      button: 0,
      buttons: 1,
      clientX: 120,
      pointerId: 7,
      pointerType: "touch",
    });
    dispatchPointer(window, "pointermove", {
      buttons: 1,
      clientX: 20,
      pointerId: 7,
      pointerType: "touch",
    });
    expect(viewport.scrollLeft).toBe(0);
  });

  it("translates vertical wheel scrolling into horizontal tab scrolling", () => {
    render(
      <ProviderTabStrip
        ariaLabel="Providers"
        scrollLeftLabel="Scroll providers left"
        scrollRightLabel="Scroll providers right"
        activeKey="p1"
        itemCount={2}
      >
        <button type="button" aria-pressed="true">
          P1
        </button>
        <button type="button" aria-pressed="false">
          P2
        </button>
      </ProviderTabStrip>,
    );

    const viewport = screen.getByRole("group", { name: "Providers" });
    stubScrollMetrics(viewport, { clientWidth: 160, scrollWidth: 360 });

    for (const modifiers of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
    ]) {
      const wheel = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        deltaY: 60,
        ...modifiers,
      });
      viewport.dispatchEvent(wheel);
      expect(wheel.defaultPrevented).toBe(false);
      expect(viewport.scrollLeft).toBe(0);
    }

    const scrollRightWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 60,
    });
    viewport.dispatchEvent(scrollRightWheel);
    expect(scrollRightWheel.defaultPrevented).toBe(true);
    expect(viewport.scrollLeft).toBe(60);

    const lineWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaMode: 1,
      deltaY: 3,
    });
    viewport.dispatchEvent(lineWheel);
    expect(lineWheel.defaultPrevented).toBe(true);
    expect(viewport.scrollLeft).toBe(108);

    viewport.scrollLeft = 200;
    const atEdgeWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
    });
    viewport.dispatchEvent(atEdgeWheel);
    expect(atEdgeWheel.defaultPrevented).toBe(false);

    const horizontalWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaX: 50,
      deltaY: 10,
    });
    viewport.dispatchEvent(horizontalWheel);
    expect(horizontalWheel.defaultPrevented).toBe(false);
  });

  it("scrolls the active and focused provider tab clear of edge chevrons", () => {
    const { rerender } = render(
      <ProviderTabStrip
        ariaLabel="Providers"
        scrollLeftLabel="Scroll providers left"
        scrollRightLabel="Scroll providers right"
        activeKey="p1"
        itemCount={4}
      >
        <button type="button" aria-pressed="true">
          P1
        </button>
        <button type="button" aria-pressed="false">
          P2
        </button>
        <button type="button" aria-pressed="false">
          P3
        </button>
        <button type="button" aria-pressed="false">
          P4
        </button>
      </ProviderTabStrip>,
    );

    const viewport = screen.getByRole("group", { name: "Providers" });
    stubScrollMetrics(viewport, { clientWidth: 160, scrollWidth: 360 });
    const tabs = [
      screen.getByRole("button", { name: "P1" }),
      screen.getByRole("button", { name: "P2" }),
      screen.getByRole("button", { name: "P3" }),
      screen.getByRole("button", { name: "P4" }),
    ];
    tabs.forEach((tab, index) => {
      stubTabOffset(tab, { offsetLeft: 10 + index * 80, offsetWidth: 70 });
    });

    rerender(
      <ProviderTabStrip
        ariaLabel="Providers"
        scrollLeftLabel="Scroll providers left"
        scrollRightLabel="Scroll providers right"
        activeKey="p3"
        itemCount={4}
      >
        <button type="button" aria-pressed="false">
          P1
        </button>
        <button type="button" aria-pressed="false">
          P2
        </button>
        <button type="button" aria-pressed="true">
          P3
        </button>
        <button type="button" aria-pressed="false">
          P4
        </button>
      </ProviderTabStrip>,
    );

    expect(viewport.scrollLeft).toBe(104);

    fireEvent.focus(screen.getByRole("button", { name: "P1" }));
    expect(viewport.scrollLeft).toBe(0);
  });
});
