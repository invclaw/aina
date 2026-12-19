# Antigravity in BB

## 1. Prepare the execution host

Install and sign in to the [official AGY CLI](https://antigravity.google/docs/cli) as the user running the BB host daemon. Linux x64 and ARM64 archives include the [workspace adapter and hooks](../packages/antigravity-acp), Bun and the [official plugin](../plugins/provider-antigravity). The plugin uses BB's shared ACP bridge. Set `AGY_BIN` to select an explicit executable. Invalid selections fail without falling back to `PATH`. Otherwise BB resolves `agy` on the execution host. Authentication, probes, model discovery, chat, usage, forks and hooks share that executable and account environment. BB ignores private CLI copies. Version 1.5.28 is the full-support baseline. Historical forks also require `agy acp` to advertise `sessionCapabilities.fork`.

```sh
agy --version
agy login
agy models
bin/bb-agy status
```

BB indexes user skills under `~/.gemini/config/skills`, `~/.gemini/skills`, `~/.agents/skills`, and enabled plugins under `~/.gemini/config/plugins` and `~/.gemini/plugins`. It also discovers project ancestor skills under `.agents/skills` and `.agent/skills`, and enabled project plugins under `.agents/plugins` and `.agent/plugins`. Run `bin/bb-agy repair` to reinstall the bundled hook.

## 2. Choose Antigravity

Select **Antigravity** in Settings → Providers and in the new thread composer. It supports **Full access** only. The official plugin owns `acp-agy` independently of `provider-acp`. The first enhanced upgrade adopts recognized `bb-agy` and Bun `agy-entry.mjs` profiles, including explicit CLI, account home and history paths, and preserves unrelated agents. Profiles with additional environment variables stay in ACP settings for reference. The official launcher does not inherit arbitrary command flags. The official plugin's saved paths take precedence. An existing provider disablement carries over to `acp-agy`.

### Continue an existing thread

Open the original thread. If its previous access was restricted or unknown, choose **Grant Full access** or **Keep read-only** under **Antigravity history** in thread options. For the CLI, use `bb thread options <id> --set antigravity-access=full` or `--set antigravity-access=read-only`. The SDK equivalent is `bb.threads.update({threadId, sessionOptions: {"antigravity-access": "full"}})`.

BB keeps the transcript and thread ID. On resume, the adapter checks the original execution host's conversation database before importing a native `acp-antigravity` identity. An unavailable or conflicting history cannot start a replacement session. Restore the original host, account and history paths before retrying. The plugin sets `acpLaunchSpec.requireRestore` so the shared ACP bridge reports restore errors without issuing `session/new`.

```sh
bb plugin enable bb--provider-antigravity
bb provider enable acp-agy
bb provider list --all --json
bb thread spawn --project "$PROJECT" --machine "$HOST" --provider acp-agy --model "$MODEL" --prompt "Remember the word orchid."
bb thread tell "$THREAD" "What word did I ask you to remember?"
```

Use `bb provider disable acp-agy` to hide the provider or `bb plugin disable bb--provider-antigravity` to unload the plugin. These choices survive restarts and leave Cursor and other agents unchanged. With the BB SDK, use `bb.providers.setEnabled({ providerId: "acp-agy", enabled: false })` or `bb.plugins.disable({ pluginId: "bb--provider-antigravity" })`. Create and continue threads with `bb.threads.spawn` and `bb.threads.send`.

## 3. 验收模型目录和实际执行

```sh
agy models
bb provider list --json
bb provider models acp-agy --json
```

BB 连接多台机器时，为后两条命令添加 `--machine <目标机器ID>`。比较模型 ID，以目标账号的当前目录为准。选一个模型实发“只回复 OK”，需要 Claude 时也验证一次实际推理。

在有界的运行中发送一条带图 steer，确认 AGY 通过执行机本地文件读取图片、原轮正常结束。Linux 上已用 AGY `1.5.17` 验证这条路径。错过最后一个 hook 且尚未被领取的 steer 沿用原会话续跑。保持 BB 的默认 steering 配置，让共享 ACP 桥在无法同轮插入时等待当前 prompt 完成，再按顺序发送。缺少插入回执时检查会话告警。

`models.json` under `~/.agy-acp/` (or `AGY_ACP_STATE_DIR`) is scoped to the execution context (resolved CLI path, CLI version, account home, and account auth fingerprint). Switching accounts or upgrading the CLI automatically refreshes from `agy models`; cached entries are used only for speed or temporary non-auth outages, and signed-out states clear the cache and report authentication required. Do not copy another host's cache across accounts.

Models with multiple effort variants (`low`, `medium`, `high`, `xhigh`) expose per-model `thought_level` reasoning controls that resolve to the concrete `agy --model` variant on execution; models without effort variants (such as Orchestrator) omit reasoning controls. Manual compaction (`/compact`) runs through the resolved `agy acp` binary (`session/resume` + `/compact`) rather than `agy -p`, and fails cleanly if the conversation has not started or the CLI lacks ACP `session/resume`. Account quota usage uses `agy usage --json` with a fallback to `agy --print /usage` on older CLIs. Full access is the only permission mode; Fast service tier, audio prompt input, and ACP-injected MCP proxy tools remain intentionally omitted.

### 显式模型强制契约（Fail-Fast）与状态隔离

- BB sends the selected model on creation, resume and fork. If a requested model is unavailable, rejected or mismatched, BB reports the error and stops.
- **状态隔离与回读**：`antigravity-acp` 在 `newSession`/`loadSession`/`resumeSession`/`prompt` 均保持显式模型绑定，缺模型时直接拒绝执行，并支持 `AGY_ACP_STATE_DIR` 隔离缓存目录。每轮结束后按优先级从 `transcript.jsonl` 的 `PLANNER_RESPONSE.model`、`~/.gemini/antigravity-cli/conversations/<cid>.db` 的 `steps.metadata` 模型枚举、以及完整小数点匹配的 `Model Selection` 回读实际执行模型；若与请求模型发生漂移，通过 `provider.modelFallback` 上报。
- **反向验收**：可保留 `~/.gemini/antigravity-cli/settings.json` 指向另一默认模型（例如旧 Flash 模型），分别验证两件事：（1）在 BB 选择目标模型时，会话状态与 transcript/SQLite 确认以所选模型执行；（2）传入不存在的模型 ID 时立即 Fail-Fast 报错且不产生新对话。

## 4. 定时续办与 Working 卡住

在 BB 内需要到点自动续跑时，创建指向当前线程的 **agent automation**。下方的 `project_id`、`thread_id` 和 `model_id` 分别使用实际项目、线程和目标机器模型 ID。

```sh
bb automation create --project "$project_id" --name "定时续办" \
  --in 10m --target-thread "$thread_id" \
  --provider acp-agy --model "$model_id" \
  --prompt "检查额度和原任务进度，条件满足时继续推进。" --json
```

只执行 `echo` 的 script automation 会把提醒写入运行记录。需要让原线程继续工作时，使用上面的 agent 方式。创建后用 `bb automation show <自动化ID> --project <项目ID>` 核对触发时间和目标线程。

With `AGY_ACP_USE_BB_AUTOMATIONS=1`, the `PreToolUse` hook intercepts `schedule` before AGY can start a native timer. It creates an unconditional one-shot [BB Automation targeting the original thread](../packages/antigravity-acp/README.md#scheduled-continuations). The denial reason includes the automation ID on success. Verify that `turn/completed` arrives without waiting for the timer and that the queue advances.

旧版本出现这类卡顿时，先核对 AGY 是否已写完回复且仍有原生定时任务处于 `RUNNING`。确认后可停止旧轮次并查看队列。若队列仍待派发，按原顺序用 `bb thread queue send "$thread_id" "$message_id" --mode auto` 推进。

## 5. 另一环境只显示 Gemini 时

Compare `agy --version`, the execution user, the configured executable and `bin/bb-agy status` on each host.

若启动的是 `agy acp`，其 `server.go` 日志显示 `Advertising available models ... count=6`，只能说明它广播六个模型，数量本身不能说明模型种类。应检查真实 ACP 返回的 ID。若 CLI 可执行某 Claude ID，而同一账号、同一 binary 的原生 ACP 在 `session/set_model` 拒绝该 ID，可定位到原生 ACP 暴露或接收的目录与 CLI 不一致；仍需比对版本、启动参数、运行用户及登录目录，才能判断具体原因。

使用本文的桥时，以目标环境的 `agy models`、BB 模型目录和真实请求结果为准。不同账号实测过不同的 Claude 模型 ID。
