# Internationalization (i18n) Guide

bb uses a unified, low-cost, zero-hardcoding internationalization architecture across the core app (`apps/app`), shared UI (`packages/shared-ui`), and plugins (`plugins/*`):

- **Core App (`apps/app`)**: Powered by a single `i18next` + `react-i18next` runtime (`apps/app/src/lib/i18n/i18next.ts`) with lazy convention-based locale pack discovery (`apps/app/src/lib/i18n/locale-packs.ts`). Business components keep only English (`en`) inline; all non-English Core copy lives in standalone per-locale packs under `apps/app/src/lib/i18n/locales/<locale>/`.
- **Shared UI (`packages/shared-ui` & `@bb/plugin-registry`)**: Uses an open BCP-47 locale contract (`createSharedTranslator(ns, catalog)` in `packages/shared-ui/src/lib/document-locale.ts`). In the host app, `useAppLocale.ts` wires `registerSharedLocaleSource` to Core's `i18next` resource store so already-mounted shared UI components automatically resolve host-loaded `shared-ui-*` translations and re-render when lazy locale packs arrive. Vendored `@bb/plugin-registry` consumers remain standalone via `@get-bb/plugin-sdk/app`.
- **Plugins (`plugins/*`)**: Completely decoupled from Core via the 3-layer plugin localization contract (L1/L2 declarative sidecar files `locales/<bcp47>.json` + L3 plugin-owned runtime catalogs in adjacent `*-locales.ts` modules or `src/locales/<bcp47>.json` wired into `experimental_createPluginI18n` / `experimental_useLocale` / `experimental_getLocale`).
- **Locale Registry & Boot Resolution (`packages/domain/src/locale.ts`)**: Single source of truth for supported locales (including optional `completeness: "complete" | "partial"` metadata), BCP-47 browser fallback resolution, and the inline `index.html` boot script injected by `apps/app/vite-locale-boot.ts`.

---

## 1. Adding User-Visible Copy in Core (`apps/app`) and Shared UI (`packages/shared-ui`)

Never hardcode user-visible English/Chinese strings in JSX text, visible attributes (`placeholder`, `aria-label`, `title`, `label`, `description`), or toasts, and never branch on `locale === "zh-CN"` / `locale !== "en"` in business logic.

### Large route namespaces (lazy-loaded per language)

Use `createI18nNamespace` (e.g. `apps/app/src/lib/i18n/onboarding-messages.ts`, `settings-messages.ts`):

- Define English keys in `EN_<NAME>_MESSAGES` and pass them to `createI18nNamespace(NAMESPACE, EN_<NAME>_MESSAGES)`.
- Add matching translation packs under `apps/app/src/lib/i18n/locales/<locale>/<name>.ts` (or `<name>.json`). `apps/app/src/lib/i18n/locale-packs.ts` discovers them automatically via `import.meta.glob("./locales/*/*.{ts,json}")` with zero manual loader registration.
- Read via `useNamespaceI18n(myNamespace)` in React components.

### Module-scoped core namespaces

Use `createAppI18n(ns, { en })` from `@/lib/i18n/create-namespace`. Keep **only** the English (`en`) dictionary inline so TypeScript strictly checks every key while keeping non-English copy out of the English startup bundle:

```ts
import { createAppI18n } from "@/lib/i18n/create-namespace";

const myDialogI18n = createAppI18n("my-dialog", {
  en: { title: "Delete {name}?", confirm: "Delete" },
});
```

Add non-English translations under the matching namespace key in `apps/app/src/lib/i18n/locales/<locale>/core.json`:

```json
{
  "my-dialog": {
    "title": "删除 {name}？",
    "confirm": "删除"
  }
}
```

- Inside React components: `const { t } = myDialogI18n.useTranslate();`
- Outside React (helpers/toasts): `myDialogI18n.t("title", { name })` or `myDialogI18n.translate(locale, "title", { name })`.
- Interpolation uses `{param}` placeholders; placeholder names must match identically across all locales.
- Multi-namespace `core.json` bundles are registered into `i18next` as isolated namespaces (with `keySeparator: false` and `nsSeparator: false` to preserve flat dot-keys) in a single batched update.

### Platform-neutral Core packages

Packages that render for both the localized app and the English CLI (for example `packages/thread-view`) must not import the React/i18next runtime. Keep their English catalog in the package as a typed flat dictionary, accept an optional translator at the rendering boundary, and default to the English translator when none is supplied. In the app, adapt that dictionary once with `createAppI18n` and pass its React-bound translator into the package renderer; add translations under the same namespace in `core.json` as usual.

Because the English dictionary is not inline at the `createAppI18n` call, register the exported catalog in `EXTERNAL_CORE_EN_NAMESPACE_SOURCES` in `scripts/check-i18n.mjs`. The checker then applies the same key, empty-string, and placeholder parity rules to `core.json` without coupling the platform-neutral package to the app runtime.

### Shared UI controls (`packages/shared-ui`)

Use `createSharedTranslator("shared-ui-<component>", { en: { ... }, ... })` from `packages/shared-ui/src/lib/document-locale.ts`:

```ts
// my-control.tsx
import { createSharedTranslator } from "../../lib/document-locale";
import { localeCatalogs } from "./my-control-locales.js";

const myControlI18n = createSharedTranslator("shared-ui-my-control", {
  en: { label: "Save" },
  ...localeCatalogs,
});

// my-control-locales.ts
export const localeCatalogs = {
  "zh-CN": { label: "保存" },
  "zh-TW": { label: "儲存" },
};
```

- Keep standalone translations in a sibling `<module>-locales.ts`. The registry follows the relative import when vendoring a component. Use the translator even for single labels. For a new language, add a locale property to this resource if standalone consumers need it.
- Always pass an explicit, unique `"shared-ui-*"` namespace so host-loaded `core.json` packs can supply translations for new languages without editing `packages/shared-ui`.
- After editing files under `packages/shared-ui/src/**`, regenerate and verify the vendored plugin registry:

```bash
node packages/plugin-registry/scripts/build-registry.mjs
node packages/plugin-registry/scripts/build-registry.mjs --check
```

---

## 2. Adding a New Language (e.g. Japanese `ja`)

Adding a 4th language requires **zero edits to business components, manual loader tables, or the i18n checker**:

1. **Register the locale** in `packages/domain/src/locale.ts` (`SUPPORTED_LOCALES`):
   ```ts
   {
     id: "ja",
     nativeLabel: "日本語",
     matchPrefixes: ["ja"],
   }
   ```
   - Omitting `completeness` defaults the locale to `"partial"`, allowing incremental translation with automatic English fallback. Set `completeness: "complete"` once full parity should be enforced by CI.
   - Zod schemas (`supportedLocaleSchema`, `appLocalePreferenceSchema`), Settings and Onboarding language pickers, browser fallback resolution (`resolveSystemLocale`), and the inline `index.html` boot script (`buildInlineLocaleBootScript`) update automatically.
2. **Drop standalone Core & Shared UI translation files** (automatically discovered by `apps/app/src/lib/i18n/locale-packs.ts` with zero manual loader wiring):
   - Add `apps/app/src/lib/i18n/locales/ja/core.json` containing any subset of Core `createAppI18n` namespaces, extra Core namespaces (`palette-*`, `plugins-*`), and `shared-ui-*` namespaces.
   - Optionally add route packs such as `apps/app/src/lib/i18n/locales/ja/onboarding.json` and `apps/app/src/lib/i18n/locales/ja/settings.json` (`.ts` or `.json`).
   - Any omitted key or namespace falls back cleanly to English (`en`), and already-mounted Core and Shared UI components re-render automatically when the lazy locale bundle resolves.
3. **Add Plugin translations (optional, independently shippable)**:
   - Drop `plugins/<plugin>/locales/ja.json` (and optionally `ja-JP.json`) for L1/L2 metadata/commands/settings/navPanels/sidebarFooter.
   - For plugins using standalone L3 JSON catalogs (such as `plugins/composer`), drop `plugins/<plugin>/src/locales/ja.json` and register it with a one-line entry in `plugins/<plugin>/src/locales/index.ts`.
   - Untranslated plugins require no edits and continue displaying English safely.

---

## 3. Localizing Plugins (L1 / L2 / L3)

Core never stores or hardcodes translations for any official or third-party plugin. Every plugin owns its own translations:

### L1/L2 — Declarative Sidecar Files (`locales/<bcp47>.json`)

Place JSON catalogs under `plugins/<plugin>/locales/` (e.g. `zh-CN.json`, `zh-TW.json`, `ja.json`). Each file is capped at 128 KiB and validated against `pluginLocaleCatalogSchema` (`packages/domain/src/plugin-locale.ts`):

```json
{
  "manifest": { "name": "工作流", "description": "运行持久化 Agent 工作流。" },
  "commands": { "workflows.open": { "title": "打开工作流" } },
  "settings": {
    "timeout": { "label": "超时时间", "optionLabels": { "fast": "快速" } }
  },
  "navPanels": { "main": { "title": "工作流" } },
  "sidebarFooter": { "status": { "label": "工作流状态" } }
}
```

- `packages/plugin-build` automatically includes `locales/` in plugin runtime packages.
- The server merges BCP-47 fallback candidates (`zh.json` -> `zh-Hans.json` -> `zh-CN.json`) and serves them via `GET /api/v1/plugins/locales?locale=<bcp47>`.
- Plugin install, upgrade, reload, uninstall, and `plugins-changed` realtime events automatically invalidate cached plugin locale catalogs in the app.

### L3 — Plugin Frontend React UI (`@get-bb/plugin-sdk/app`)

For module-local catalogs, use the Shared UI sibling pattern above with `experimental_createPluginI18n({ en: { ... }, ...localeCatalogs })`. Each plugin owns these resources, including plugins with multiple independent translators such as Git. The checker reads the static `localeCatalogs` export and compares each locale with the English keys and placeholders. Keep all translated values in the resource, including partial locales.

For a plugin-wide JSON catalog, keep English defaults inline in `plugins/<plugin>/src/i18n.ts` (`EN_<PLUGIN>_MESSAGES`) and place non-English translations in standalone plugin-owned JSON catalogs under `plugins/<plugin>/src/locales/<bcp47>.json` (registered in `plugins/<plugin>/src/locales/index.ts`, as in `plugins/composer`):

```ts
// plugins/my-plugin/src/i18n.ts
import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { MY_PLUGIN_LOCALE_CATALOGS } from "./locales/index.js";

export const EN_MY_PLUGIN_MESSAGES = {
  title: "Demo",
  items: "{count} items",
} satisfies Record<string, string>;

export type MyPluginMessages = Readonly<typeof EN_MY_PLUGIN_MESSAGES>;

export const myPluginI18n = experimental_createPluginI18n({
  en: EN_MY_PLUGIN_MESSAGES,
  ...MY_PLUGIN_LOCALE_CATALOGS,
});
```

```ts
// plugins/my-plugin/src/locales/index.ts
import type { MyPluginMessages } from "../i18n.js";
import zhCN from "./zh-CN.json";
import zhTW from "./zh-TW.json";

export const MY_PLUGIN_LOCALE_CATALOGS = {
  "zh-CN": zhCN,
  "zh-TW": zhTW,
} satisfies Readonly<Record<string, Partial<MyPluginMessages>>>;
```

- In React components: `const t = myPluginI18n.useT();` or `const { locale, t } = myPluginI18n.useI18n();`.
- Outside React: `myPluginI18n.t("title")` or `myPluginI18n.tFor(locale, "title")`.
- Vendored `@bb/plugin-registry` components automatically use the open BCP-47 plugin SDK flavor (`lib/document-locale.ts` backed by `@get-bb/plugin-sdk/app`) with zero direct host DOM coupling.

---

## 4. Anti-Regression Checks & CI Guardrails

Run the automated i18n checker locally before committing:

```bash
pnpm run check:i18n
node --test scripts/check-i18n.test.mjs
```

To verify end-to-end low-cost locale extensibility in an isolated temporary worktree (registering a synthetic `ja` locale with standalone packs only, asserting strict diff boundaries, running `check-i18n.mjs`, multi-package typechecks, `@bb/app` and official plugin builds, and real Settings/runtime drills, then cleaning up automatically):

```bash
scripts/run-resource-isolated -- node scripts/verify-new-locale-registration.mjs
```

The worktree lives under `${XDG_CACHE_HOME:-~/.cache}/bb-verify-locale`. A RAM-backed `/tmp` would hold the checkout and a pnpm store in memory and lower the limit the checks run under. Turbo runs one task at a time for the same reason. If a run is killed, remove leftover `run-*` directories there and run `git worktree prune`.

`scripts/check-i18n.mjs` runs automatically in both `scripts/local-ci.mjs` (`plan-guards`) and `.github/workflows/ci.yml`, enforcing:

1. **Dynamic locale & dictionary discovery**: Reads `SUPPORTED_LOCALES` (including `completeness: "complete" | "partial"`) directly from `packages/domain/src/locale.ts`, discovers Core route namespaces (`apps/app/src/lib/i18n/*-messages.ts`), validates `apps/app/src/lib/i18n/locales/<locale>/core.json` against all `createAppI18n`, registered external platform-neutral Core, `createSharedTranslator`, and extra Core (`palette-*`, `plugins-*`) namespaces, and validates both plugin L1/L2 `locales/*.json` sidecars and plugin L3 `src/locales/*.json` catalogs—with zero hardcoded locale lists.
2. **Dictionary integrity & completeness rules**: Rejects invalid JSON, duplicate JSON keys, duplicate namespaces, unknown namespaces/keys, empty strings, and `{placeholder}` mismatches. Enforces 100% key completeness and cross-locale parity for `completeness: "complete"` locales (`zh-CN`, `zh-TW`), while allowing incremental partial coverage with English fallback for `partial` locales.
3. **Locale branches**: Use dictionary lookup in business logic. The checker tracks literal comparisons, switch cases and `startsWith` on common locale identifiers (including `locale`, `language` and `lang`) outside the named locale infrastructure exceptions.
4. **Hardcoded UI copy**: Production JS/TS and JSX/TSX under `apps/app/src`, `packages/shared-ui/src`, `packages/thread-view/src` and every directory under `plugins` are scanned, including plugins without sidecars. The checker looks at JSX text and visible attributes (including `aria-roledescription`), dialog content, browser prompts, direct `toast`/`appToast` messages and inline descriptions, and initializers of variables named `label` or ending in `Label`. It follows conditional results, logical fallbacks, concatenation and template fragments. It skips test and generated directories, technical tokens and variable-only templates.
   - **Named copy**: props, object fields, parameter defaults and variables whose names end in `Label`, `Message`, `Tooltip`, `Placeholder`, `Title`, `Hint`, `Reason` or `Alt`; arguments of `setError`, `showError` and similar setters; and return values of functions with such names (also `Description`, `Text` and `Copy`). In plugins this covers `.tsx`/`.jsx` files and `app`, `components`, `hooks`, `ui` and `views` directories, so protocol and CLI text stays out.
   - **Object shapes**: `label`, `title`, `body` and `description` count in `{ title, body }` notices and in objects with a handler such as `onSelect`, `onClick` or `run`.
   - **Skipped**: titles in command registrations (rule 6 checks their ids), `errorMessage` next to `showErrorToast: false`, functions named `*ForMessage` and `fixtures.ts` files.
   - **Known false positives**: the baseline still holds a few entries that need no translation, such as enum return values, CLI-only text, English defaults used only by stories, and labels matched by their English text and localized downstream. Check where a string is rendered before translating it.
   - **Manual review**: bare `label`, `title` and `description` in other objects are not flagged, because registries keep English there and localize it by id at render time. The check also cannot resolve aliases, arbitrary wrappers, copy held in other variables or text returned by the server.
5. **Date and time display**: Pass the active locale to `Intl.DateTimeFormat`, `toLocaleDateString`, `toLocaleTimeString` and `toLocaleString` with inline date or time options. Outside locale infrastructure the checker flags missing, `undefined` and string literal locales, plus direct returns of "Today", "Yesterday" or "Tomorrow". It skips direct `resolvedOptions()` lookups and discarded `Intl.DateTimeFormat(...).format(...)` results used for validation.
6. **Plugin registration coverage**: Ids passed to `settings.define`, `commands.register`, `composer.experimental_registerCommand` and `slots.navPanel` must appear in the plugin's `locales/<tag>.json`. An id missing from every locale file is reported as `plugin-locale`. Ids come from literals and from constants in the same file or one relative import away. Other registration titles, such as composer menu items and tabs, have no locale section yet.

### Reducing the baseline

`scripts/i18n-baseline.json` stores one entry per occurrence, grouped by file. The key includes the diagnostic kind and full whitespace-normalized text, with `{}` for template substitutions. The initial inventory comes from `5e67fe7a9a` and includes historical locale branches. Line moves are free. Adding a duplicate, replacing a message or moving it to a different file fails even if the total stays flat.

Use `node scripts/check-i18n.mjs --list` for locations. After translating old copy or removing branches, run the following and review the deletions. The write command rejects additions even with `--init`, which only initializes a missing baseline. A change that adds a rule must therefore delete the baseline, run `--write --init` and confirm that the diff removes no entry.

```bash
node scripts/check-i18n.mjs --write
pnpm run check:i18n
```

## 5. Product name

Copy people read says **aina**, in every language. Names that code, plugins,
data or upstream services depend on stay bb: the `bb` command, `bb-app`,
`~/.bb`, `BB_*`, `@bb/*`, `@get-bb/*`, plugin manifest and API names, bb
connect, bb account, bb cloud, the bb desktop and mobile apps, and BB Community.

`node scripts/check-product-name.mjs` checks this in CI. Add `--write` to rewrite
offending copy, then review the diff for commands or identifiers. Official
plugins under `plugins/` are outside the check, so their pages still say bb.
