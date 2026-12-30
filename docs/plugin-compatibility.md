# Plugin compatibility baseline

Our required compatibility baseline is the stable public plugin contract of [get-bb/bb desktop-v0.52.0](https://github.com/get-bb/bb/releases/tag/desktop-v0.52.0) (`d7a3c5d715c00f32decdbaf309e9b74e1ae89de7`, SDK 0.6.255). This is the nearest upstream desktop tag in the history of our verified release `fork-v0.52.0-20261216.3` (`4909806832737a1332a0f2edb9d640218100f9f3`). It is a published, non-prerelease ancestor of both that release and the candidate. Advancing it requires new evidence.

**Bridge regression resolved in [#66](https://github.com/invclaw/bb/issues/66).** The unchanged exhaustive `ThreadDeltaKind` consumer passes against upstream and the corrected candidate. Both the failing and passing candidates report SDK 0.6.256. The [reproduction below](#stable-bridge-regression) distinguishes them.

## What authors can rely on

- Preserve valid plugin manifests, engine checks, installation, activation, disable and reload, settings and stored data. Preserve documented stable SDK entry points and the types and behavior reachable through them. This includes server registration, CLI commands, storage and migrations, RPC, events, SDK calls, app contributions and composer handles, host and process APIs, provider contracts and public testing helpers. Preserve accepted inputs, return guarantees, defaults, ordering and cleanup. Stable regressions block merge under [ADR 0003](adr/0003-plugin-compatibility.md).
- Use the [baseline SDK](https://github.com/get-bb/bb/tree/d7a3c5d715c00f32decdbaf309e9b74e1ae89de7/packages/plugin-sdk) and [audit list](https://github.com/get-bb/bb/blob/d7a3c5d715c00f32decdbaf309e9b74e1ae89de7/docs/api_to_audit.md) together. Report experimental APIs separately, including `experimental_` members, associated experimental types and documented previews such as prompt history, panel tabs and provider bridge registration. Official plugins can use these too. Private workspace modules, internal SDK paths and DOM structure are outside the public contract.
- In backend and browser plugin SDKs, `system.version()` reports the packaged Linux fork as `installKind: "npm"` and `source: "npm"` for baseline consumers. Starting with SDK 0.6.257, read the optional `result.distribution` for the original `installKind: "fork"` and `source: "github"`. Update status reads and actions likewise report `support.mode` as `"npm"` for the fork and expose `"fork"` through `support.distribution?.mode` when supported. Use the stable fields when the extension is absent. Core update tools still receive the original values.
- Distribution extensions include experimental thread creation context, list grouping and row decorations, activity queries, provider host option derivation, native root provider options, `generalSettings.locale` (`"system" | "en" | "zh-CN" | "zh-TW"`, defaulting to `"system"` in `system.config()`, optional in `system.updateGeneralSettings()`, and defaulted to `"system"` in baseline `renderSlot` `system` test fakes), unified plugin localization (`experimental_useLocale()`, `experimental_getLocale()`, and `experimental_createPluginI18n()` on `@get-bb/plugin-sdk/app` starting with SDK 0.6.259, `experimental_locale` / `experimental_setLocale` on `renderSlot`, and optional sidecar `locales/<bcp47>.json` files for plugin-owned manifest, theme, command, and declarative settings translations without modifying `package.json`), and `placement?: "metadata" | "before-title"` (`ExperimentalThreadRowMetadataPlacement`) on `experimental_threadRowMetadata` starting with SDK 0.6.261 alongside the `AlarmClock` and `AlarmClockCheck` icons (plugins targeting older hosts can omit `placement` to keep `"metadata"` and pass `fallback="Clock"` on icons). SDK 0.6.265 adds the inline `"before-project"` placement for right-aligned controls before the optional project label. SDK 0.6.267 adds native agent session import (`capabilities.experimental_supportsSessionImport`, `experimental_sessionImportHostContract` on `@get-bb/plugin-sdk/host`, and `experimental_runSessionImportConformance` on `@get-bb/plugin-sdk/provider-bridge/testing`). Detect them and provide a fallback or declare a dependency on this distribution. The [opt-in steering grammar](provider-plugin-api.md) adds `input.delivery` and `input.rejected` outside the default bridge vocabulary. The raw thread log and experimental bridge testing kit include the stored `turn/input/delivery` event. The stable backend and browser plugin SDKs keep the baseline event vocabulary. Never assume upstream accepts distribution extensions.

## Verification record

Linux x86-64, Node 24.22.1, pnpm 12.26.0. Candidate `6e8a5eafd057c9f4e912d6b8e28e6df4d111669e`, workspace SDK 0.6.256, source server and CLI from the same revision. The upstream review found the baseline itself as merge base with no upstream-only patch or trial conflicts. Inspection of the public entry points and contract changes found additions including the extensions above. The provider delta grammar also changes outside the SDK directory. The SDK package suite reported 515 passing tests with Turbo cache reuse.

We repeated the plugin builds and host operations after #66. All five upstream packages below typechecked against candidate declarations and produced plugin bundles from unmodified tag sources. Official IDs are reserved. Local path attempts for Memory and Tasks were refused, and Custom Instructions and Prompt Library were already installed. For the host run we extracted upstream Memory and Tasks into their identical bundled source locations before installing via the supported registry. We used automatic installations for the other three, whose source trees also match the tag.

| Origin and plugin            | Version | Observed on isolated server                                                                                  |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| Upstream Memory              | 0.2.0   | Installed, saved a global memory and found the same ID and summary after disable and enable                  |
| Upstream Tasks               | 0.1.2   | Installed, created project PROD and task PROD-1, listed it in backlog                                        |
| Upstream Custom Instructions | 0.1.0   | Set and read back baseline63                                                                                 |
| Upstream Prompt Library      | 0.1.0   | Enabled, starred baseline63, disabled, re-enabled and listed the same prompt ID                              |
| Upstream Scheduled Send      | 0.1.0   | Running at startup, scheduling untested                                                                      |
| Local official Todo          | 0.1.0   | Installed, added T-1 and listed it after reload                                                              |
| Local official Bookmarks     | 0.1.3   | Installed, returned an empty list with total zero while Todo was disabled                                    |
| External Remote Bridge       | 0.1.0   | Installed from path, lifecycle service running, token list returned success and an empty array               |
| External File Download       | 0.1.0   | Installed from path, disabled and enabled back to running. Server entry is empty, browser downloads untested |

These observations cover selected server workflows. They leave UI rendering, daemon execution, provider interoperability, other platforms, packaged release binaries, old prebuilt bundles and upgrades from existing databases unverified. External packages used workspace dependencies. This run cannot establish compatibility for every consumer. See the [report-only trial](plugin-compatibility-trial.md).

## Reproduction

Use Bash in a fresh disposable checkout of the candidate with the upstream tag available. Set `COLLECTION` to a clone of [bb-plugins](https://github.com/invclaw/bb-plugins). Use free loopback ports. The first launch with only SDK declarations failed to build runtime imports, so build the full SDK first.

```bash
set -eu
tag=desktop-v0.52.0
git describe --tags --match 'desktop-v*' 4909806832737a1332a0f2edb9d640218100f9f3
node scripts/upstream-review.mjs "$(git rev-parse HEAD)" "$tag" "$(git rev-parse "$tag^{}")"
pnpm install --frozen-lockfile
scripts/run-resource-isolated -- pnpm exec turbo run build:types typecheck test --filter=@get-bb/plugin-sdk
scripts/run-resource-isolated -- pnpm exec turbo run build --filter=@get-bb/plugin-sdk

d=$(mktemp -d)
mkdir "$d/home"
ln -s "$PWD/packages" "$d/packages"
ln -s "$PWD/node_modules" "$d/node_modules"
isolated=(env -i PATH="$PATH" HOME="$d/home" NODE_ENV=development
  BB_DATA_DIR="$d/data" BB_SERVER_URL=http://127.0.0.1:39163
  BB_SERVER_BIND_HOST=127.0.0.1 BB_SERVER_PORT=39163 BB_HOST_DAEMON_PORT=39164
  node --conditions=source --import tsx)
candidate() { "${isolated[@]}" apps/cli/src/index.ts "$@"; }
for p in memory tasks custom-instructions prompt-library scheduled-send; do
  git diff --exit-code "$tag" -- "plugins/$p"
  git archive "$tag" "plugins/$p" | tar x -C "$d"
  ln -s "$PWD/plugins/$p/node_modules" "$d/plugins/$p/"
  node_modules/.bin/tsrs -p "$d/plugins/$p"
  candidate plugin build "$d/plugins/$p"
done
git archive "$tag" plugins/memory plugins/tasks | tar x
git -C "$COLLECTION" archive 0e08d8cd8654c6781b6031c7f4504b51fd425d8f \
  plugins/remote-bridge plugins/file-download | tar x -C "$d"
ln -s "$PWD/plugins/prompt-library/node_modules" "$d/plugins/remote-bridge/"
scripts/run-resource-isolated -- "${isolated[@]}" apps/server/src/index.ts >"$d/server.log" 2>&1 &
server_job=$!
```

In the same shell after startup, check the plugin sources and results against the table.

```bash
candidate plugin list
for p in "$d/plugins/remote-bridge" "$d/plugins/file-download" todo bookmarks builtin:memory builtin:tasks; do
  candidate plugin install "$p" --yes
done
reload_plugin() { candidate plugin disable "$1"; candidate plugin enable "$1"; }
candidate instructions set baseline63
candidate instructions get
candidate plugin enable bb--prompt-library
candidate prompts star baseline63
reload_plugin bb--prompt-library
candidate prompts list
candidate remote-bridge token list --json
reload_plugin file-download
candidate todo add baseline63
candidate plugin disable todo
candidate bookmarks list
candidate plugin enable todo
candidate todo list
candidate memory add --scope global --name baseline63 --summary sample --details durable --reason verify
reload_plugin memory
candidate memory search baseline63
candidate tasks project create --name Product --prefix PROD
candidate tasks create --project PROD --title baseline63
candidate tasks list --project PROD
```

Stop only the temporary Node server identified by its unique `BB_DATA_DIR`, wait for `$server_job` to exit before starting another scoped job and remove the temporary directory after the scratch checks.

## Stable bridge regression

The [public bridge facade](../packages/plugin-sdk/src/provider-bridge.ts) exports `ThreadDeltaKind` without an experimental marker. The experimental registration hook does not mark that type experimental. Commit `753c369f14` expanded the union. The unchanged lookup table below compiled with the upstream SDK but failed with TS2739 on `9810f0374e6db093b9873f99b9459923f4c4b1ad` because it lacked both new keys. At `6e8a5eafd0` the same consumer exited 0 against both sets of bundled declarations. This clears the source compatibility blocker.

The built candidate SDK accepted `input.accepted` under both schemas. Only the opt-in schema accepted `input.delivery` and `input.rejected`. These probes cover declarations and runtime validation. They do not exercise a live ACP session.

Run these probes from the candidate checkout using the variables above.

```bash
git clone --shared . "$d/up"
git -C "$d/up" checkout --detach "$tag"
(cd "$d/up" && pnpm install --frozen-lockfile)
scripts/run-resource-isolated -- bash -c 'cd "$1" && pnpm exec turbo run build:types --filter=@get-bb/plugin-sdk' _ "$d/up"
mkdir "$d/fixture"
cat >"$d/fixture/bridge.ts" <<'TS'
import type { ThreadDeltaKind } from "@get-bb/plugin-sdk/provider-bridge";
type Known = "input.accepted" | "input.provider" | "turn.open" | "turn.mainRun"
  | "turn.boundary" | "item.open" | "item.close" | "item.progress"
  | "item.textDelta" | "item.textClose" | "item.outputDelta"
  | "command.outputSnapshot" | "usage" | "contextWindow" | "context.compacted"
  | "context.cleared" | "turn.diff" | "thread.started" | "thread.identity"
  | "thread.name" | "extension.state" | "provider.rateLimits" | "provider.error"
  | "provider.modelFallback" | "provider.warning" | "unhandled" | "session.ended"
  | "session.reset";
declare const labels: Record<Known, string>;
const exhaustive: Record<ThreadDeltaKind, string> = labels;
TS
for root in "$d/up" "$PWD"; do
  ln -sfn "$root/plugins/prompt-library/node_modules" "$d/fixture/node_modules"
  node_modules/.bin/tsrs --ignoreConfig --noEmit --skipLibCheck --strict --module esnext --moduleResolution bundler "$d/fixture/bridge.ts" || echo "consumer=$?"
done
node --input-type=module <<'JS'
import { threadDeltaSchema, experimental_steeringThreadDeltaSchema as steering }
  from "./packages/plugin-sdk/dist/provider-bridge.js";
const clientRequestId = "creq_abcdefghjk";
for (const delta of [
  {kind: "input.accepted", clientRequestId},
  {kind: "input.delivery", clientRequestId, delivery: "queued"},
  {kind: "input.rejected", clientRequestId, reason: "steer_not_sent", message: "Stopped"}
]) console.log(delta.kind, threadDeltaSchema.safeParse(delta).success, steering.safeParse(delta).success);
JS
```

## Stored thread events

The #52 integration review found that restoring the bridge delta union alone left a second regression. An exhaustive record keyed by the event type returned by `bb.sdk.threads.events.list` lacked `turn/input/delivery` (TS2741). The 49 keys from the upstream tag now compile unchanged against both backend and browser bundled declarations. The plugin bindings filter events before pagination and keep the same vocabulary in both wait methods. Realtime subscriptions carry timeline changes without advertising extension event names. The CLI and core timeline retain delivery information. The server test in `public-thread-messages.test.ts` reads a one-row page ending at a delivery record, checks explicit type selection and exercises both waits. The SDK public type tests cover the return types.

## Scratch controls

In a disposable clone, each case started at the candidate. The workflow checks committed paths against a merge base. The consumer check used unchanged Prompt Library with its root SDK import mapped to scratch source. The unmodified control passed.

| Independent change                                                  | SDK version workflow | Consumer                        |
| ------------------------------------------------------------------- | -------------------- | ------------------------------- |
| Rename stable BbPluginApi.storage to storageProbe                   | Exit 1               | TS2339 at server.ts lines 41–42 |
| Same break with constant and package bumped to 0.6.257              | Exit 0               | Same failure                    |
| Add independent exported ProbeLabel type                            | Exit 1               | Passed                          |
| Rename experimental_threadDisplayTitle export to experimental_probe | Exit 1               | Passed, unused by this consumer |

The workflow detects edits to listed files without a version file edit. It cannot classify a break, and even a real bump can accompany one. The consumer only detects what it uses. No scratch edits ship.

```bash
git clone --shared . "$d/scratch"
ln -s "$PWD/packages/plugin-sdk/node_modules" "$d/scratch/packages/plugin-sdk/"
cat >"$d/check.json" <<'JSON'
{"extends":"./plugins/prompt-library/tsconfig.json","compilerOptions":{
  "paths":{"@get-bb/plugin-sdk":["./scratch/packages/plugin-sdk/src/index.ts"],
           "@/*":["./packages/shared-ui/src/*"]},
  "typeRoots":["./plugins/prompt-library/node_modules/@types"]}}
JSON
cd "$d/scratch"
git branch base
consumer() { "$d/node_modules/.bin/tsrs" -p "$d/check.json"; }
consumer
probe() {
  git commit -am "$1"
  GITHUB_BASE_REF=base node .github/workflows/check-plugin-sdk-version.mjs || echo "gate=$?"
  consumer || echo "consumer=$?"
}
git switch -c stable base
sed -i 's/readonly storage: PluginStorage/readonly storageProbe: PluginStorage/' packages/plugin-sdk/src/backend-contract.ts
probe stable
sed -i 's/0\.6\.256/0.6.257/' packages/domain/src/plugin-sdk-version.ts packages/plugin-sdk/package.json
probe bumped
git switch -c addition base
echo 'export type ProbeLabel = string;' >>packages/plugin-sdk/src/index.ts
probe additive
git switch -c experimental base
sed -i 's/export { experimental_threadDisplayTitle }/export { experimental_threadDisplayTitle as experimental_probe }/' packages/plugin-sdk/src/index.ts
probe experimental
cd -
```
