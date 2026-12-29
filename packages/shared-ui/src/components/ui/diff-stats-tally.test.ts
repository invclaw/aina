import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DiffStatsTally, getDiffSizeBarBlocks } from "./diff-stats-tally";

describe("DiffStatsTally", () => {
  it("formats insertions and deletions with thousands separators", () => {
    const html = renderToStaticMarkup(
      createElement(DiffStatsTally, { insertions: 1234, deletions: 56 }),
    );
    expect(html).toContain("+1,234");
    expect(html).toContain("-56");
  });

  it("hides zero counts when hideZero is enabled", () => {
    const html = renderToStaticMarkup(
      createElement(DiffStatsTally, {
        insertions: 1000,
        deletions: 0,
        hideZero: true,
      }),
    );
    expect(html).toContain("+1,000");
    expect(html).not.toContain("-0");
  });
});

describe("getDiffSizeBarBlocks", () => {
  it("fills one block for a one-line change", () => {
    expect(getDiffSizeBarBlocks({ insertions: 1, deletions: 0 })).toEqual({
      added: 1,
      removed: 0,
    });
  });

  it("caps large changes at five blocks split by share", () => {
    expect(getDiffSizeBarBlocks({ insertions: 129, deletions: 107 })).toEqual({
      added: 3,
      removed: 2,
    });
  });
});
