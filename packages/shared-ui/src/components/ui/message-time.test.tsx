// @vitest-environment jsdom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setDocumentLocale } from "../../lib/document-locale.js";
import {
  MessageTime,
  formatShortMessageTime,
  formatDayMessageTime,
} from "./message-time.js";

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.bbLocale;
  vi.restoreAllMocks();
});

it("uses the selected language for the message clock, day and tooltip with an English browser", () => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
  const now = new Date(2026, 11, 24, 12, 4);
  const timestamp = now.getTime();
  setDocumentLocale("zh-CN");
  expect(formatShortMessageTime(timestamp, now)).toBe("12:04");
  setDocumentLocale("en");
  const { getByRole } = render(
    <MessageTime timestamp={timestamp} now={now} format="short" />,
  );
  const time = getByRole("time");
  expect(time.textContent).toMatch(/12:04\s*PM/u);
  act(() => setDocumentLocale("zh-CN"));
  expect(time.textContent).toBe("12:04");
  expect(time.title).toBe(
    now.toLocaleString("zh-CN", { dateStyle: "full", timeStyle: "long" }),
  );
  expect(formatDayMessageTime(timestamp, now)).toBe("今天 12:04");
  expect(formatShortMessageTime(timestamp, new Date(2027, 0, 1))).toBe(
    "2026年12月24日 12:04",
  );
  act(() => setDocumentLocale("zh-TW"));
  expect(time.textContent).toBe("下午12:04");
  expect(formatDayMessageTime(timestamp, now)).toBe("今天 下午12:04");
});
