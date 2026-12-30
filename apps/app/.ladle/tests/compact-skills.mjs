const page = await browser.getPage("main");
if (
  !/promptbox--prompt-box-internal--(compact-skills|new-thread-home-skills)/.test(
    page.url(),
  )
) {
  throw new Error(
    "Open the Compact skills or New thread home skills story in preview mode first",
  );
}
const editor = "[data-promptbox-compact] .ProseMirror";
await page.waitForSelector(editor);
await page.click(editor);
async function skillPosition() {
  await page.waitForFunction(() =>
    [
      ...document.querySelectorAll(
        "[data-promptbox-compact] [data-promptbox-typeahead-menu] button",
      ),
    ].some((button) => button.textContent.includes("moss-hardening-review")),
  );
  return page.evaluate(() => {
    const menu = document.querySelector(
      "[data-promptbox-compact] [data-promptbox-typeahead-menu]",
    );
    const skill = [...menu.querySelectorAll("button")].find((button) =>
      button.textContent.includes("moss-hardening-review"),
    );
    const rect = skill.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (!skill.contains(document.elementFromPoint(x, y)))
      throw new Error("The skill is clipped or covered");
    return { x, y };
  });
}
await page.keyboard.type("/");
await skillPosition();
await page.keyboard.type("review");
await page.waitForFunction(
  () =>
    !document
      .querySelector("[data-promptbox-typeahead-menu]")
      ?.textContent.includes("gh-fix-ci"),
);
const point = await skillPosition();
await page.mouse.click(point.x, point.y);
await page.waitForFunction(
  () =>
    !document.querySelector("[data-promptbox-typeahead-menu]") &&
    document
      .querySelector(".ProseMirror")
      .textContent.includes("moss-hardening-review"),
);
