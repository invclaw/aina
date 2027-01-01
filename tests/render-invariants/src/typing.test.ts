import { describe, expect, it } from "vitest";
import { rerendered, summarize, type RenderSession } from "./render-session.js";
import { useRenderFixture } from "./test-fixture.js";

const KEYSTROKE_DELAY_MS = 80;
const COMPOSER = "#thread-detail-follow-up-composer";
const COMPOSER_BOX = `[data-composer-box]:has(${COMPOSER})`;
const QUESTION_FORM = "[data-question-form]";
const QUESTION_ANSWER = `${QUESTION_FORM} textarea`;
async function typeAfterFirstCharacter(
  session: RenderSession,
  selector: string,
): Promise<void> {
  await session.page.click(selector);
  await session.page.keyboard.type("a");
  await session.settle();
  await session.reset();
  await session.page.keyboard.type("bcdefgh", { delay: KEYSTROKE_DELAY_MS });
  await session.settle();
}

describe("render invariants", () => {
  const context = useRenderFixture();
  const { inThread } = context;

  it("typing an Ask User Question answer renders nothing outside the question form", async () => {
    await inThread(context.fixture.questionThreadId, async (session) => {
      await session.page
        .locator(`${QUESTION_FORM} button`, { hasText: "Other" })
        .click();
      await typeAfterFirstCharacter(session, QUESTION_ANSWER);
      await expect
        .poll(() => session.page.inputValue(QUESTION_ANSWER))
        .toBe("abcdefgh");
      const report = await session.report({ container: QUESTION_FORM });
      const outside = rerendered(report).filter(
        (render) => !render.insideContainer,
      );
      expect(summarize(outside)).toEqual([]);
    });
  });

  it("uses equal side insets when a long draft expands the composer", async () => {
    await inThread(context.fixture.timelineThreadId, async ({ page }) => {
      const editor = page.locator(COMPOSER);
      await editor.fill("输入一段需要自动换行的文字".repeat(20));
      try {
        await page
          .locator(
            `[data-promptbox]:not([data-promptbox-compact]):has(${COMPOSER})`,
          )
          .waitFor();
        const insets = await editor.evaluate((el) => {
          const region = el.closest("[data-promptbox-input-region]");
          if (!region) throw new Error("Missing composer input region");
          const outer = region.getBoundingClientRect();
          const inner = el.getBoundingClientRect();
          return {
            left: inner.left - outer.left,
            right: outer.right - inner.right,
          };
        });
        expect(insets.right).toBeCloseTo(insets.left, 0);
      } finally {
        await editor.fill("");
      }
    });
  });

  it("keeps two lines after a soft wrap until the empty editor loses focus", async () => {
    await inThread(context.fixture.timelineThreadId, async ({ page }) => {
      const editor = page.locator(COMPOSER);
      const compact = page.locator(`[data-promptbox-compact]:has(${COMPOSER})`);
      const lines = () =>
        editor.evaluate((element) => {
          const content = element.closest("[data-promptbox-editor-content]");
          if (!content) throw new Error("Missing editor content");
          return (
            content.getBoundingClientRect().height /
            parseFloat(getComputedStyle(element).lineHeight)
          );
        });
      try {
        await editor.fill(
          "A long draft that wraps across several lines. ".repeat(30),
        );
        await expect.poll(lines, { timeout: 5000 }).toBeGreaterThan(2);
        await editor.fill("短");
        await expect.poll(lines, { timeout: 5000 }).toBeCloseTo(2, 1);
        await editor.fill("");
        expect(await compact.count()).toBe(0);
        await editor.blur();
        await compact.waitFor();
      } finally {
        await editor.fill("");
        await editor.blur();
      }
    });
  });

  it("typing in the composer renders nothing outside the composer box", async () => {
    await inThread(context.fixture.timelineThreadId, async (session) => {
      await typeAfterFirstCharacter(session, COMPOSER);
      await expect
        .poll(() => session.page.locator(COMPOSER).innerText())
        .toBe("abcdefgh");
      const report = await session.report({ container: COMPOSER_BOX });
      const outside = rerendered(report).filter(
        (render) => !render.insideContainer,
      );
      await session.page.keyboard.press("ControlOrMeta+a");
      await session.page.keyboard.press("Backspace");
      expect(summarize(outside)).toEqual([]);
    });
  });
});
