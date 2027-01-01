import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { runI18nCheck, scanRepository } from "./check-i18n.mjs";

function createFixture(files) {
  const dir = mkdtempSync(join(tmpdir(), "bb-check-i18n-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return dir;
}

const VALID_BASELINE = JSON.stringify({
  version: 2,
  total: 0,
  files: {},
});

const VALID_COMPONENT = `
import { createAppI18n } from "@/lib/i18n/create-namespace";

const sampleI18n = createAppI18n("sample-widget", {
  en: {
    save: "Save {count} items",
    placeholder: "Search items…",
    close: "Close dialog",
    savedToast: "Saved changes",
  },
});

export function SampleWidget() {
  const { t } = sampleI18n.useTranslate();
  console.warn("Internal diagnostic log should not trigger i18n check");
  const endpoint = "/api/v1/system/config";
  const docsUrl = "https://example.com/docs";
  return (
    <div className="flex items-center gap-2" data-endpoint={endpoint} data-url={docsUrl}>
      <input placeholder={t("placeholder")} />
      <button aria-label={t("close")} onClick={() => toast.success(t("savedToast"))}>
        {t("save", { count: 2 })}
      </button>
      <code>npm install @get-bb/plugin-sdk</code>
    </div>
  );
}
`;

await test("passes on properly translated TSX, non-UI strings, URLs, logs, and test files", () => {
  const dir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "apps/app/src/components/SampleWidget.tsx": VALID_COMPONENT,
    "apps/app/src/components/SampleWidget.test.tsx": `
      export function TestHarness() {
        return <button>Hardcoded test button text is ignored</button>;
      }
    `,
    "apps/app/src/components/SampleWidget.stories.tsx": `
      export function Story() {
        return <button>Hardcoded story copy is ignored</button>;
      }
    `,
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, true, result.failures.join("\n"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("fails on hardcoded button text, placeholder, aria-label, toast, and dialog copy", () => {
  const cases = [
    {
      name: "button JSX text",
      code: `export function A() { return <button>Save changes</button>; }`,
      pattern: /jsx-text/,
    },
    {
      name: "input placeholder",
      code: `export function B() { return <input placeholder="Enter project name" />; }`,
      pattern: /jsx-attr:placeholder/,
    },
    {
      name: "aria-label",
      code: `export function C() { return <button aria-label="Close settings panel" />; }`,
      pattern: /jsx-attr:aria-label/,
    },
    {
      name: "toast error",
      code: `export function D() { toast.error("Failed to save settings"); return <div />; }`,
      pattern: /\[toast\]/,
    },
    {
      name: "dialog copy",
      code: `export function E() { return <DialogTitle>Delete this item?</DialogTitle>; }`,
      pattern: /jsx-text/,
    },
  ];

  for (const testCase of cases) {
    const dir = createFixture({
      "scripts/i18n-baseline.json": VALID_BASELINE,
      "apps/app/src/components/Target.tsx": testCase.code,
    });
    try {
      const result = runI18nCheck({ rootDir: dir });
      assert.equal(result.ok, false, `Expected ${testCase.name} to fail`);
      assert.match(result.failures.join("\n"), testCase.pattern);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

await test("fails on business-layer hardcoded locale branches (zh-CN or !== en)", () => {
  const dir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "apps/app/src/lib/bad-branch.ts": `
      export function label(locale: string) {
        return locale === "zh-CN" ? "关闭" : "Off";
      }
    `,
    "plugins/demo/app.tsx": `
      export function format(locale: string) {
        return locale !== "en" ? "非英文" : "English";
      }
    `,
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    const combined = result.failures.join("\n");
    assert.match(combined, /bad-branch\.ts.*hardcoded locale branch/);
    assert.match(combined, /plugins\/demo\/app\.tsx.*hardcoded locale branch/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("fails on missing dictionary keys, extra keys, empty values, and placeholder mismatches", () => {
  const dir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "apps/app/src/lib/broken-dict.ts": `
      import { createAppI18n } from "@/lib/i18n/create-namespace";
      export const brokenI18n = createAppI18n("broken", {
        en: {
          greeting: "Hello {name}",
          onlyInEn: "Only English",
        },
        "zh-CN": {
          greeting: "你好 {user}",
          extraKey: "多余的键",
        },
        "zh-TW": {
          greeting: "   ",
          onlyInEn: "僅英文",
        },
      });
    `,
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    const combined = result.failures.join("\n");
    assert.match(combined, /placeholder mismatch for "greeting" in "zh-CN"/);
    assert.match(combined, /locale "zh-CN" is missing key "onlyInEn"/);
    assert.match(combined, /locale "zh-CN" has extra key "extraKey"/);
    assert.match(
      combined,
      /locale "zh-TW" has empty string for key "greeting"/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("per-file ratchet rejects removing a literal from file A while adding a new one to file B", () => {
  const dir = createFixture({
    "scripts/i18n-baseline.json": JSON.stringify({
      version: 2,
      total: 1,
      files: {
        "apps/app/src/components/OldFile.tsx": [
          "[jsx-text] Untranslated button",
        ],
      },
    }),
    "apps/app/src/components/OldFile.tsx": `export function OldFile() { return <div />; }`,
    "apps/app/src/components/NewFile.tsx": `export function NewFile() { return <button>Untranslated button</button>; }`,
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    assert.match(
      result.failures.join("\n"),
      /NewFile\.tsx.*New \[jsx-text\] Untranslated button/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("validates plugin sidecar locales/*.json parity and schema", () => {
  const dir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "plugins/demo/locales/zh-CN.json": JSON.stringify({
      manifest: { name: "示例" },
      commands: { "demo.run": { title: "运行" } },
    }),
    "plugins/demo/locales/zh-TW.json": JSON.stringify({
      manifest: { name: "範例" },
      unknownSection: {},
    }),
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    const combined = result.failures.join("\n");
    assert.match(combined, /unknown top-level section "unknownSection"/);
    assert.match(combined, /missing key "commands\.demo\.run\.title"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const REGISTRY_WITH_COMPLETE_AND_PARTIAL = `
export const SUPPORTED_LOCALES = [
  {
    id: "en",
    nativeLabel: "English",
    matchPrefixes: ["en"],
    completeness: "complete",
  },
  {
    id: "zh-CN",
    nativeLabel: "简体中文",
    matchPrefixes: ["zh-cn"],
    completeness: "complete",
  },
  {
    id: "zh-TW",
    nativeLabel: "繁體中文",
    matchPrefixes: ["zh-tw"],
    completeness: "complete",
  },
  {
    id: "ja",
    nativeLabel: "日本語",
    matchPrefixes: ["ja"],
  },
] as const;
`;

const BASE_DYNAMIC_FIXTURE = {
  "scripts/i18n-baseline.json": VALID_BASELINE,
  "packages/domain/src/locale.ts": REGISTRY_WITH_COMPLETE_AND_PARTIAL,
  "apps/app/src/lib/i18n/preload-locale.ts": `
    export const DEMO_ROUTE_NAMESPACE = "demo-route";
  `,
  "apps/app/src/lib/i18n/demo-route-messages.ts": `
    import { createI18nNamespace } from "./create-namespace";
    import { DEMO_ROUTE_NAMESPACE } from "./preload-locale";
    export const EN_DEMO_ROUTE_MESSAGES = {
      title: "Demo route",
      count: "{count} items",
    } as const;
    export const demoRouteI18n = createI18nNamespace(
      DEMO_ROUTE_NAMESPACE,
      EN_DEMO_ROUTE_MESSAGES,
    );
  `,
  "apps/app/src/lib/i18n/locales/zh-CN/demo-route.ts": `
    export default {
      title: "示例路由",
      count: "{count} 项",
    };
  `,
  "apps/app/src/lib/i18n/locales/zh-TW/demo-route.ts": `
    export default {
      title: "範例路由",
      count: "{count} 項",
    };
  `,
  "apps/app/src/components/DemoCard.tsx": `
    import { createAppI18n } from "@/lib/i18n/create-namespace";
    const demoCardI18n = createAppI18n("demo-card", {
      en: {
        title: "Hello {name}",
        cancel: "Cancel",
      },
    });
    export function DemoCard() {
      const { t } = demoCardI18n.useTranslate();
      return <button>{t("cancel")}</button>;
    }
  `,
  "packages/shared-ui/src/components/ui/demo-badge.tsx": `
    import { createSharedTranslator } from "../../lib/document-locale";
    const demoBadgeI18n = createSharedTranslator("shared-ui-demo-badge", {
      en: {
        label: "Badge {count}",
        dismiss: "Dismiss",
      },
    });
    export function DemoBadge() {
      const { t } = demoBadgeI18n.useTranslate();
      return <span>{t("dismiss")}</span>;
    }
  `,
  "apps/app/src/lib/i18n/locales/zh-CN/core.json": JSON.stringify({
    "demo-card": {
      title: "你好 {name}",
      cancel: "取消",
    },
    "palette-groups": {
      Threads: "会话",
    },
  }),
  "apps/app/src/lib/i18n/locales/zh-TW/core.json": JSON.stringify({
    "demo-card": {
      title: "你好 {name}",
      cancel: "取消",
    },
    "palette-groups": {
      Threads: "對話",
    },
  }),
};

await test("passes on valid complete core.json, dynamic route namespaces, and valid partial 4th locale", () => {
  const dir = createFixture({
    ...BASE_DYNAMIC_FIXTURE,
    "apps/app/src/lib/i18n/locales/ja/core.json": JSON.stringify({
      "demo-card": {
        title: "こんにちは {name}",
      },
      "shared-ui-demo-badge": {
        label: "バッジ {count}",
      },
    }),
    "apps/app/src/lib/i18n/locales/ja/demo-route.json": JSON.stringify({
      title: "デモルート",
    }),
    "plugins/demo/locales/zh-CN.json": JSON.stringify({
      manifest: { name: "示例" },
      commands: { "demo.run": { title: "运行" } },
    }),
    "plugins/demo/locales/zh-TW.json": JSON.stringify({
      manifest: { name: "範例" },
      commands: { "demo.run": { title: "執行" } },
    }),
    "plugins/demo/locales/ja.json": JSON.stringify({
      manifest: { name: "デモ" },
    }),
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, true, result.failures.join("\n"));
    assert.deepEqual(result.failures, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("dynamic route discovery validates settings, onboarding, and a third namespace across complete and partial locales with exact diagnostics", (t) => {
  const dir = "apps/app/src/lib/i18n";
  const files = {
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/domain/src/locale.ts": REGISTRY_WITH_COMPLETE_AND_PARTIAL,
  };
  for (const ns of ["settings", "onboarding", "third"]) {
    const upper = ns.toUpperCase();
    files[`${dir}/${ns}-messages.ts`] = `
      export const EN_${upper}_MESSAGES = {
        hello: "Hello {name}",
        bye: "Goodbye",
      } as const;
      export const messages = createI18nNamespace(
        "${ns}",
        EN_${upper}_MESSAGES,
        {
          "zh-CN": () => import("./locales/zh-CN/${ns}"),
          "zh-TW": () => import("./locales/zh-TW/${ns}"),
          ja: () => import("./locales/ja/${ns}"),
        },
      );
    `;
    for (const tag of ["zh-CN", "zh-TW"]) {
      files[`${dir}/locales/${tag}/${ns}.ts`] =
        `export default { hello: "你好 {name}", bye: "再见" };`;
    }
    files[`${dir}/locales/ja/${ns}.ts`] =
      `export default { hello: "こんにちは {name}" };`;
  }

  const rootDir = createFixture(files);
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));

  assert.deepEqual(
    scanRepository(rootDir).errors,
    [],
    "Route-only fixture must pass with zero spurious missing core.json errors",
  );

  const cases = [
    {
      label: "settings / zh-CN deleted key",
      ns: "settings",
      tag: "zh-CN",
      body: { hello: "你好 {name}" },
      expectedErrors: ['core:settings: locale "zh-CN" is missing key "bye"'],
    },
    {
      label: "third / zh-TW deleted key",
      ns: "third",
      tag: "zh-TW",
      body: { hello: "你好 {name}" },
      expectedErrors: ['core:third: locale "zh-TW" is missing key "bye"'],
    },
    {
      label: "third / ja partial translation",
      ns: "third",
      tag: "ja",
      body: { hello: "こんにちは {name}" },
      expectedErrors: [],
    },
    {
      label: "third / ja unknown key",
      ns: "third",
      tag: "ja",
      body: { oops: "誤り" },
      expectedErrors: [
        'core:third: locale "ja" has extra key "oops" not present in "en"',
      ],
    },
    {
      label: "third / ja whitespace-only value",
      ns: "third",
      tag: "ja",
      body: { hello: " " },
      expectedErrors: [
        'core:third: locale "ja" has empty string for key "hello"',
      ],
    },
    {
      label: "third / ja placeholder mismatch",
      ns: "third",
      tag: "ja",
      body: { hello: "こんにちは {user}" },
      expectedErrors: [
        'core:third: placeholder mismatch for "hello" in "ja" (en: [name], ja: [user])',
      ],
    },
    {
      label: "onboarding / ja placeholder mismatch",
      ns: "onboarding",
      tag: "ja",
      body: { hello: "こんにちは {user}" },
      expectedErrors: [
        'core:onboarding: placeholder mismatch for "hello" in "ja" (en: [name], ja: [user])',
      ],
    },
  ];

  for (const testCase of cases) {
    const relFile = `${dir}/locales/${testCase.tag}/${testCase.ns}.ts`;
    const fullFile = join(rootDir, relFile);
    const original = files[relFile];
    writeFileSync(fullFile, `export default ${JSON.stringify(testCase.body)};`);
    try {
      const { errors } = scanRepository(rootDir);
      assert.deepEqual(
        errors,
        testCase.expectedErrors,
        `Unexpected diagnostics for ${testCase.label}`,
      );
    } finally {
      writeFileSync(fullFile, original);
    }
  }
});

await test("requires complete locale core.json whenever createAppI18n namespaces exist", (t) => {
  const {
    "apps/app/src/lib/i18n/locales/zh-TW/core.json": _omitted,
    ...fixtureWithoutZhTwCore
  } = BASE_DYNAMIC_FIXTURE;
  const rootDir = createFixture(fixtureWithoutZhTwCore);
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));

  const { errors } = scanRepository(rootDir);
  assert.deepEqual(errors, [
    "Core bundle: missing apps/app/src/lib/i18n/locales/zh-TW/core.json",
  ]);
});

await test("rejects missing keys on complete locales in core.json and extra namespace parity drift", () => {
  const dir = createFixture({
    ...BASE_DYNAMIC_FIXTURE,
    "apps/app/src/lib/i18n/locales/zh-TW/core.json": JSON.stringify({
      "demo-card": {
        title: "你好 {name}",
      },
      "palette-groups": {},
    }),
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    assert.deepEqual(result.failures, [
      'apps/app/src/lib/i18n/locales/zh-TW/core.json [demo-card]: locale "zh-TW" is missing key "cancel"',
      'apps/app/src/lib/i18n/locales/zh-TW/core.json [palette-groups]: locale "zh-TW" is missing key "Threads" present in "zh-CN"',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("rejects duplicate JSON keys, unknown namespaces, unknown keys, empty strings, placeholder mismatches, and invalid JSON in core.json", () => {
  const dir = createFixture({
    ...BASE_DYNAMIC_FIXTURE,
    "apps/app/src/lib/i18n/locales/zh-CN/core.json": `{
      "demo-card": {
        "title": "你好 {name}",
        "title": "重复键",
        "cancel": "取消"
      },
      "demo-card": {
        "title": "你好 {name}",
        "cancel": "取消"
      },
      "unknown-ns": {
        "foo": "bar"
      },
      "palette-groups": {
        "Threads": "会话"
      }
    }`,
    "apps/app/src/lib/i18n/locales/zh-TW/core.json": JSON.stringify({
      "demo-card": {
        title: "你好 {wrong}",
        cancel: "   ",
        extraKey: "不應該存在",
      },
      "palette-groups": {
        Threads: "對話",
      },
    }),
    "apps/app/src/lib/i18n/locales/ja/core.json": "{ invalid json",
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    assert.equal(result.failures.length, 7);
    const combined = result.failures.join("\n");
    assert.match(combined, /duplicate JSON key "demo-card\.title"/);
    assert.match(combined, /duplicate JSON key "demo-card"/);
    assert.match(combined, /unknown namespace "unknown-ns"/);
    assert.match(combined, /placeholder mismatch for "title" in "zh-TW"/);
    assert.match(combined, /zh-TW.*empty string for key "cancel"/);
    assert.match(combined, /zh-TW.*extra key "extraKey"/);
    assert.match(combined, /ja\/core\.json: invalid JSON/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("rejects invalid partial 4th locale entries in core.json and route packs with exact diagnostics", () => {
  const dir = createFixture({
    ...BASE_DYNAMIC_FIXTURE,
    "apps/app/src/lib/i18n/locales/ja/core.json": JSON.stringify({
      "demo-card": {
        title: "こんにちは {wrong}",
        cancel: "  ",
        ghostKey: "余分なキー",
      },
      "shared-ui-demo-badge": {
        label: "バッジ {other}",
        unknownSharedKey: "余分",
      },
      "not-a-real-ns": {
        a: "b",
      },
    }),
    "apps/app/src/lib/i18n/locales/ja/demo-route.json": JSON.stringify({
      count: "{wrongCount} 件",
      unknownRouteKey: "余分",
    }),
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    assert.deepEqual(result.failures, [
      'core:demo-route: placeholder mismatch for "count" in "ja" (en: [count], ja: [wrongCount])',
      'core:demo-route: locale "ja" has extra key "unknownRouteKey" not present in "en"',
      'apps/app/src/lib/i18n/locales/ja/core.json [demo-card]: placeholder mismatch for "title" in "ja" (en: [name], ja: [wrong])',
      'apps/app/src/lib/i18n/locales/ja/core.json [demo-card]: locale "ja" has empty string for key "cancel"',
      'apps/app/src/lib/i18n/locales/ja/core.json [demo-card]: locale "ja" has extra key "ghostKey" not present in "en"',
      'apps/app/src/lib/i18n/locales/ja/core.json [shared-ui-demo-badge]: placeholder mismatch for "label" in "ja" (en: [count], ja: [other])',
      'apps/app/src/lib/i18n/locales/ja/core.json [shared-ui-demo-badge]: locale "ja" has extra key "unknownSharedKey" not present in "en"',
      'apps/app/src/lib/i18n/locales/ja/core.json: unknown namespace "not-a-real-ns"',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("validates plugin L3 src/locales/*.json catalogs against EN_*_MESSAGES for complete and partial locales", () => {
  const pluginEnFile = `
    export const EN_WIDGET_MESSAGES = {
      send: "Send",
      prefix: "Project: {label}",
    } satisfies Record<string, string>;
  `;

  const validDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/domain/src/locale.ts": REGISTRY_WITH_COMPLETE_AND_PARTIAL,
    "plugins/widget/src/i18n.ts": pluginEnFile,
    "plugins/widget/src/locales/zh-CN.json": JSON.stringify({
      send: "发送",
      prefix: "项目：{label}",
    }),
    "plugins/widget/src/locales/zh-TW.json": JSON.stringify({
      send: "傳送",
      prefix: "專案：{label}",
    }),
    "plugins/widget/src/locales/ja.json": JSON.stringify({
      send: "送信",
    }),
  });
  try {
    const validResult = runI18nCheck({ rootDir: validDir });
    assert.equal(validResult.ok, true, validResult.failures.join("\n"));
    assert.deepEqual(validResult.failures, []);
  } finally {
    rmSync(validDir, { recursive: true, force: true });
  }

  const invalidDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/domain/src/locale.ts": REGISTRY_WITH_COMPLETE_AND_PARTIAL,
    "plugins/widget/src/i18n.ts": pluginEnFile,
    "plugins/widget/src/locales/zh-CN.json": `{
      "send": "发送",
      "send": "重复"
    }`,
    "plugins/widget/src/locales/zh-TW.json": JSON.stringify({
      send: "   ",
      prefix: "專案：{wrong}",
      extra: "多餘",
    }),
    "plugins/widget/src/locales/ja.json": JSON.stringify({
      prefix: "プロジェクト：{wrong}",
      unknownKey: "不明",
    }),
  });
  try {
    const invalidResult = runI18nCheck({ rootDir: invalidDir });
    assert.equal(invalidResult.ok, false);
    assert.equal(invalidResult.failures.length, 7);
    const combined = invalidResult.failures.join("\n");
    assert.match(combined, /duplicate JSON key "send"/);
    assert.match(combined, /zh-CN.*missing key "prefix"/);
    assert.match(combined, /zh-TW.*empty string for key "send"/);
    assert.match(combined, /placeholder mismatch for "prefix" in "zh-TW"/);
    assert.match(combined, /zh-TW.*extra key "extra"/);
    assert.match(combined, /placeholder mismatch for "prefix" in "ja"/);
    assert.match(combined, /ja.*extra key "unknownKey"/);
  } finally {
    rmSync(invalidDir, { recursive: true, force: true });
  }
});

await test("rejects cross-kind namespace collisions across createAppI18n, route namespaces, shared-ui, and extra core namespaces", () => {
  const dir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "apps/app/src/lib/i18n/preload-locale.ts": `
      export const SHARED_ROUTE_NS = "route-collides-app";
      export const ROUTE_SHARED_UI_NS = "route-collides-shared-ui";
    `,
    "apps/app/src/lib/i18n/route-a-messages.ts": `
      import { createI18nNamespace } from "./create-namespace";
      import { SHARED_ROUTE_NS } from "./preload-locale";
      export const EN_ROUTE_A_MESSAGES = { title: "Route A" } as const;
      export const routeAI18n = createI18nNamespace(SHARED_ROUTE_NS, EN_ROUTE_A_MESSAGES);
    `,
    "apps/app/src/lib/i18n/route-b-messages.ts": `
      import { createI18nNamespace } from "./create-namespace";
      import { ROUTE_SHARED_UI_NS } from "./preload-locale";
      export const EN_ROUTE_B_MESSAGES = { title: "Route B" } as const;
      export const routeBI18n = createI18nNamespace(ROUTE_SHARED_UI_NS, EN_ROUTE_B_MESSAGES);
    `,
    "packages/shared-ui/src/components/ui/colliding-shared.tsx": `
      import { createSharedTranslator } from "../../lib/document-locale";
      export const a = createSharedTranslator("shared-collides-app", {
        en: { ok: "OK" },
      });
      export const b = createSharedTranslator("route-collides-shared-ui", {
        en: { ok: "OK" },
      });
    `,
    "apps/app/src/components/CollidingApp.tsx": `
      import { createAppI18n } from "@/lib/i18n/create-namespace";
      export const c1 = createAppI18n("route-collides-app", {
        en: { title: "App" },
      });
      export const c2 = createAppI18n("shared-collides-app", {
        en: { title: "App" },
      });
      export const c3 = createAppI18n("palette-groups", {
        en: { title: "App" },
      });
    `,
  });
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    const combined = result.failures.join("\n");
    assert.match(combined, /Duplicate .*namespace "route-collides-app"/);
    assert.match(combined, /Duplicate .*namespace "shared-collides-app"/);
    assert.match(combined, /Duplicate .*namespace "route-collides-shared-ui"/);
    assert.match(combined, /Duplicate .*namespace "palette-groups"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("detects exactly the ten UI strings in the source coverage matrix", (t) => {
  const rootDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "apps/app/src/Case.tsx": `export const a=<div>
<button>Save current changes</button>
<input placeholder="Search all messages"/>
<Custom title="Select this folder"/>
<span>{t("already.translated")}</span>
</div>;
toast.success("Copied to clipboard");
console.warn("Background task stopped");
const selector = "[data-check='active']";`,
    "packages/shared-ui/src/Case.tsx":
      "export const x=<button>Remove this item</button>;",
    "plugins/fresh/app.tsx":
      "export const x=<button>Create new profile</button>;",
    "plugins/known/app.tsx":
      "export const x=<button>Export project data</button>;",
    "plugins/known/locales/zh-CN.json": "{}",
    "apps/app/src/notice.ts": `appToast.error("Upload failed", {
 description:"Choose another file"});
console.error("Connection reset by peer");
logger.info("Starting background worker");
const route="/api/v1/jobs";
throw new Error("Internal invariant violated");
toast.success(\`Saved \${name} successfully\`);`,
  });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const { result, ok } = runI18nCheck({ rootDir });
  assert.equal(ok, false);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.literalOccurrences.map((hit) => hit.text).sort(),
    [
      "Save current changes",
      "Search all messages",
      "Select this folder",
      "Copied to clipboard",
      "Remove this item",
      "Create new profile",
      "Export project data",
      "Upload failed",
      "Choose another file",
      "Saved {} successfully",
    ].sort(),
  );
});

await test("covers carousel roles, application URL fallback, dialog and conditional copy", (t) => {
  const rootDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/shared-ui/src/carousel.tsx": `const x=<div aria-roledescription="carousel"><div aria-roledescription="slide"/></div>`,
    "apps/app/src/application-url.ts": `appToast.error(ok ? t("key") : "Couldn't open application link", {
 description: error instanceof Error ? error.message : "Check that the destination app is installed."
 });
 toast(\`\${entry.hostName}: \${entry.errorMessage}\`);
 toast(t("done"),{description: failed && \`Retry \${name}\`});
 window.confirm("Delete this item?");`,
    "plugins/fresh/Dialog.tsx": `const x=<Dialog title={busy ? "Please wait" : t("title")}>{ok && "Done"}</Dialog>`,
  });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  assert.deepEqual(
    runI18nCheck({ rootDir })
      .result.literalOccurrences.map((h) => h.text)
      .sort(),
    [
      "carousel",
      "slide",
      "Couldn't open application link",
      "Check that the destination app is installed.",
      "Retry {}",
      "Delete this item?",
      "Please wait",
      "Done",
    ].sort(),
  );
});

await test("flags implicit and fixed date locales, relative days and label copy", (t) => {
  const rootDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/shared-ui/src/message-time.ts": `
      function day() { return "Today"; }
      date.toLocaleTimeString(undefined, { hour: "numeric" });
      date.toLocaleDateString();
      date.toLocaleString(undefined, { timeStyle: "long" });
    `,
    "plugins/fresh/dateGroups.ts": `
      const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long" });
      const label = recent ? "Yesterday" : t("older");
    `,
    "packages/thread-view/src/status.ts": 'const taskLabel = "Task finished";',
    "apps/app/src/format.ts": `
      const actionLabel = t("action");
      new Intl.DateTimeFormat(locale, { month: "long" });
      Intl.DateTimeFormat().resolvedOptions().timeZone;
      new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
      date.toLocaleTimeString(locale);
      count.toLocaleString(undefined, { maximumFractionDigits: 2 });
    `,
  });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const { ok, result } = runI18nCheck({ rootDir });
  assert.equal(ok, false);
  assert.deepEqual(result.literalOccurrences.map((hit) => hit.text).sort(), [
    "DateTimeFormat: en-US",
    "Task finished",
    "Today",
    "Yesterday",
    "toLocaleDateString: default",
    "toLocaleString: default",
    "toLocaleTimeString: default",
  ]);
});

await test("flags copy in named props, fields, defaults, setters and helpers", (t) => {
  const rootDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "plugins/fresh/app.tsx": `
      const i18n = experimental_createPluginI18n({
        en: { errorMessage: "Dictionary copy" },
      });
      function Panel({ pendingLabel = "Default copy" }) {
        const failureMessage = "Variable copy";
        setLoadError("Setter copy");
        return <>
          <Row actionLabel="Attribute copy" enterKeyHint="search" data-id="Id copy" />
          <pre aria-label="Pre copy">ignored output</pre>
        </>;
      }
      const statusLabel = (ok) => (ok ? "Helper copy" : t("bad"));
      const menu = [{ label: "Menu copy", onSelect }];
      const notice = { title: "Notice title", body: "Notice body" };
      const registry = { id: "x", title: "Localized by id later" };
      mutate({ errorMessage: "Field copy" });
      const searchText = "Search only";
    `,
    "plugins/fresh/server.ts": 'rpc({ errorMessage: "Protocol text" });',
  });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const { ok, result } = runI18nCheck({ rootDir });
  assert.equal(ok, false);
  assert.deepEqual(result.literalOccurrences.map((hit) => hit.text).sort(), [
    "Attribute copy",
    "Default copy",
    "Field copy",
    "Helper copy",
    "Menu copy",
    "Notice body",
    "Notice title",
    "Pre copy",
    "Setter copy",
    "Variable copy",
  ]);
});

await test("flags registered plugin ids that every locale file omits", (t) => {
  const catalog = JSON.stringify({
    settings: { known: { label: "x" } },
    commands: { open: { title: "x" } },
  });
  const rootDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/domain/src/locale.ts": `export const SUPPORTED_LOCALES = [
      { id: "en" }, { id: "zh-CN", completeness: "complete" },
    ];`,
    "plugins/fresh/locales/zh-CN.json": catalog,
    "plugins/fresh/keys.ts": 'export const IMPORTED = "imported";',
    "plugins/fresh/server.ts": `
      import { IMPORTED } from "./keys.js";
      bb.settings.define({ known: {}, forgotten: {}, [IMPORTED]: {} });
      app.commands.register({ id: "open" });
    `,
    "plugins/bare/app.ts": 'app.slots.navPanel({ id: "main" });',
  });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const { failures } = runI18nCheck({ rootDir });
  assert.deepEqual(
    failures.map((failure) => failure.replace(/^.*New /u, "")).sort(),
    [
      "[plugin-locale] navPanels.main",
      "[plugin-locale] settings.forgotten",
      "[plugin-locale] settings.imported",
    ],
  );
});

await test("skips copy that is never shown or is localized by id", (t) => {
  const rootDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/domain/src/locale.ts": `export const SUPPORTED_LOCALES = [
      { id: "en" }, { id: "zh-CN", completeness: "complete" },
    ];`,
    "plugins/fresh/locales/zh-CN.json": JSON.stringify({
      commands: { open: { title: "x" } },
    }),
    "plugins/fresh/app.tsx": `
      app.commands.register({ id: "open", title: "Open it", run });
      app.composer.experimental_registerCommand({ id: "lost", title: "Lost it", run });
      const item = { title: "Shown item", run };
    `,
    "plugins/fresh/app/model/fixtures.ts": 'const title = "Sample thread";',
    "apps/app/src/meta.ts": `
      const quiet = { errorMessage: "Never shown", showErrorToast: false };
      const loud = { errorMessage: "Shown on failure", showErrorToast: true };
      function kindForMessage() { return "generic"; }
    `,
  });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  assert.deepEqual(
    runI18nCheck({ rootDir })
      .failures.map((failure) => failure.replace(/^.*New /u, ""))
      .sort(),
    [
      "[plugin-locale] commands.lost",
      "[prop:errorMessage] Shown on failure",
      "[prop:title] Shown item",
    ],
  );
});

await test("only line moves and reductions preserve the literal multiset", (t) => {
  const file = "apps/app/src/edit.tsx";
  const prefix = "Long text ".repeat(10);
  const button = (suffix) => `<button>${prefix}${suffix}</button>`;
  const rootDir = createFixture({
    "scripts/placeholder": "",
    [file]: `<>${button("one")}${button("two")}</>`,
  });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const check = (write = false) => runI18nCheck({ rootDir, write }).ok;
  assert.equal(runI18nCheck({ rootDir, write: true, init: true }).ok, true);
  const edit = (contents) => writeFileSync(join(rootDir, file), contents);
  edit(`\n<>\n${button("two")}\n${button("one")}</>`);
  assert.equal(check(), true);
  for (const suffix of ["three", "one"]) {
    edit(`<>${button("one")}${button(suffix)}</>`);
    assert.equal(check(), false);
    assert.equal(check(true), false);
  }
  edit(button("one"));
  assert.equal(check(), false);
  assert.equal(check(true), true);
  assert.equal(check(), true);
});

await test("shared and plugin locale branches use the same ratchet as App copy", (t) => {
  const rootDir = createFixture({
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/shared-ui/src/sign-in-panel.tsx":
      'const label = locale === "zh-TW" || locale === "zh-CN" ? "完成" : "Complete";',
    "plugins/fresh/branch.ts": `switch(state.language){case "pt-BR": break;}
 if ("en" === currentLocale || lang.startsWith("ja")) show();`,
  });
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const outcome = runI18nCheck({ rootDir, write: true, init: true });
  assert.equal(outcome.ok, false);
  assert.equal(
    outcome.failures.filter((msg) => msg.includes("hardcoded locale branch"))
      .length,
    5,
  );
});

await test("rejects inline locale dictionaries and scalar choices outside translator calls", () => {
  const dir = createFixture({
    "packages/domain/src/locale.ts": REGISTRY_WITH_COMPLETE_AND_PARTIAL,
    "plugins/demo/extra.ts": 'const extra = {["zh-TW"]: {save:"儲存"}};',
    "packages/shared-ui/src/badge.ts":
      'const labels = {en: "Save", fr: "Enregistrer"} as const; pickLocaleValue(locale, labels);',
    "plugins/demo/app.ts":
      'experimental_createPluginI18n({ en: {save: "Save"}, "pt-BR": {save: "Salvar"} });',
    "apps/app/src/button.ts":
      'createAppI18n("button", { en: {save: "Save"}, ja: {save: "保存"} });',
  });
  try {
    const errors = scanRepository(dir).errors.join("\n");
    for (const locale of ["fr", "pt-BR", "ja", "zh-TW"])
      assert.ok(
        errors.includes('inline non-English locale "' + locale + '"'),
        errors,
      );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const [file, factory] of [
  [
    "packages/shared-ui/src/badge",
    'createSharedTranslator("shared-ui-badge", ',
  ],
  ["plugins/demo/ui/badge", "experimental_createPluginI18n("],
]) {
  await test("checks complete and partial sibling catalogs for " + file, () => {
    const dir = createFixture({
      ...BASE_DYNAMIC_FIXTURE,
      [file + ".ts"]:
        'import {localeCatalogs} from "./badge-locales.js"; const badge = ' +
        factory +
        '{en:{title:"Hello {name}",ok:"OK"}, ...localeCatalogs});',
      [file + "-locales.ts"]:
        'export const localeCatalogs={"zh-CN":{title:"你好 {name}",ok:"好的"},"zh-TW":{title:"你好 {name}",ok:"好"},ja:{ok:"はい"}};',
    });
    try {
      assert.deepEqual(scanRepository(dir).errors, []);
      const path = join(dir, file + "-locales.ts");
      writeFileSync(
        path,
        'export const localeCatalogs={"zh-CN":{ok:"好"},ja:{title:"こんにちは {other}"}};',
      );
      const errors = scanRepository(dir).errors.join("\n");
      assert.match(errors, /missing locale zh-TW/);
      assert.match(errors, /zh-CN.*missing key "title"/);
      assert.match(errors, /placeholder mismatch for "title" in "ja"/);
      assert.doesNotMatch(errors, /ja.*missing key/);
      rmSync(path);
      assert.match(
        scanRepository(dir).errors.join("\n"),
        /expected localeCatalogs/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

await test("validates core.json against external platform-neutral Core catalogs", () => {
  const files = {
    "scripts/i18n-baseline.json": VALID_BASELINE,
    "packages/domain/src/locale.ts": REGISTRY_WITH_COMPLETE_AND_PARTIAL,
    "packages/thread-view/src/timeline-text.ts": `
      export const EN_TIMELINE_TEXT = {
        "turn.worked": "Worked",
        "turn.workedFor": "Worked for",
      } as const;
    `,
    "apps/app/src/components/thread/timeline/thread-timeline-text-i18n.ts": `
      import { EN_TIMELINE_TEXT } from "@bb/thread-view";
      import { createAppI18n } from "@/lib/i18n/create-namespace";
      export const threadTimelineTextI18n = createAppI18n("thread-timeline", {
        en: EN_TIMELINE_TEXT,
      });
    `,
    "apps/app/src/lib/i18n/locales/zh-CN/core.json": JSON.stringify({
      "thread-timeline": {
        "turn.worked": "已完成",
        "turn.workedFor": "工作了",
      },
    }),
    "apps/app/src/lib/i18n/locales/zh-TW/core.json": JSON.stringify({
      "thread-timeline": {
        "turn.worked": "已完成",
      },
    }),
  };
  const dir = createFixture(files);
  try {
    const result = runI18nCheck({ rootDir: dir });
    assert.equal(result.ok, false);
    assert.match(
      result.failures.join("\n"),
      /thread-timeline\]: locale "zh-TW" is missing key "turn\.workedFor"/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
