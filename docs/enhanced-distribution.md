# BB 增强版交付计划

Linux ships one `bb-<tag>-linux-<arch>.tar.gz` per architecture (x64 and arm64). See [installation](../scripts/fork-release/enhanced/README.md), [acceptance](enhanced-distribution-spec.md), [ADR 0001](adr/0001-enhanced-distribution.md) and the [glossary](../GLOSSARY.md).

## 用户路径

1. 从 BB Release 下载对应架构的 Linux 包，解压后照常运行 `bin/bb-app`。
2. 要用 AGY，在运行 BB 的用户下安装并登录官方 `agy`。BB 自动识别它并准备配套功能。要用 Cursor，直接从 BB 的登录入口完成 Cursor SDK 登录。二者可独立使用。
3. 从 BB 的模型选择器开始会话。无需手动编辑 `customAgents`、安装额外运行时、克隆插件仓库或运行 npm。
4. 升级时换到新版增强包。保留各自的启停状态和现有自定义配置。

## 首版能力

| 接入   | 用户可用的功能                                                 | 权限行为                                           |
| ------ | -------------------------------------------------------------- | -------------------------------------------------- |
| AGY    | 模型选择、历史 Fork、Side Chat、同轮 Steer、用量查询、定时续办 | 权限选择器只显示 Full access。工具执行时不逐次询问 |
| Cursor | SDK 模型选择、Auto Review、历史 Fork、Side Chat                | 保持 SDK 适配器的 Auto Review 默认行为             |

两者的权限配置相互独立，其他 Agent 的权限保持原样。历史 Fork 从有检查点的成功轮次创建独立会话，不回退工作区文件，也不补建旧轮次的检查点。

## 实施顺序

### 1. 先验证适配器版本

- The [workspace adapter and hooks](../packages/antigravity-acp) ship with the [Antigravity plugin](../plugins/provider-antigravity). Authentication, probes, chat, usage, forks and hook management share one executable and account environment. See [CLI selection and capability checks](agy-acp.md).
- Check login, model selection and chat with the [pinned Cursor SDK adapter](https://github.com/hxy91819/cursor-acp/tree/d1cbf7dd1a4d5d7fcf99ef87cb59a41e8910cd5d) and bundled runtime without cursor-agent.
- 两个适配器和配套插件均按已验收的源码提交及依赖锁构建。发布记录列出对应版本，用户升级时无需自行匹配。

### 2. 打包 Linux x64 和 ARM64 运行时

在归档前放入适配器、运行时、必要插件和 Hook。每个版本按架构各生成一个 Linux 归档及对应校验文件。复用 BB 随包的 Node，AGY 适配器和 Hook 直接在 BB 的 Node 运行时上执行，增强包不再提供 Bun。安装路径从当前运行包和运行用户环境解析，不带入打包机的路径、凭据或插件数据。

### 3. 接入与配置

- 复用 BB 的 Agent 发现、启停和模型选择入口。内置 `provider-acp` 和外置 `acp-extensions` 有重叠的提供方 ID。增强包只需注册增强接入，保留其他 ACP 提供方及其配置。
- The official `bb--provider-antigravity` plugin owns `acp-agy` even when `provider-acp` is disabled. Saved custom AGY commands cannot take over this ID. See [Antigravity setup](agy-acp.md).
- BB migrates verified Antigravity conversations in place and preserves unresolved transcripts as read-only.
- Cursor 登录可复用首次引导的终端。还要覆盖跳过引导和登录过期两种情况，提供可再次访问的登录入口与随包登录命令。
- AGY 启动器和 Hook 必须能在没有系统 Bun 的环境中直接使用 BB 随包的 Node 运行时。Hook 仅处理由增强版发起的任务，单独运行官方 CLI 时保持原有行为。

### 4. 能力不完整时

按实际探测结果提供功能。某一项不可用时，在对应 Agent 的状态中说明缺失的能力、原因和修复步骤。修复后重新检测，保留用户主动关闭的状态。

- AGY 显式可执行文件路径无效时直接报错并指出配置路径（不静默回退到 `PATH`）；未配置显式路径且 `PATH` 中缺失 `agy` 时报告未安装。版本低于 `1.5.28` 或 `agy acp` 未声明分叉支持时，说明缺失能力和升级步骤，保留已验证可用的对话和末尾分叉。不能将指定历史轮次的请求悄悄改成从最新轮次分叉。
- Hook 安装或调用失败时，说明受影响的同轮 Steer 或定时续办功能，提供重新配置 Hook 的入口。普通对话和已验证可用的分叉仍可使用。
- AGY 故障不影响 BB 启动或 Cursor 使用。Cursor 未登录或登录失效时，仅提示重新登录 Cursor。

### 5. 验收

AGY 和 Cursor 分别运行真实多轮会话。前两轮分别写入不同标记，从第一轮创建 Fork 和 Side Chat，确认两者只继承第一个标记。末尾分支和原会话应保留两个标记。继续其中一条分支，验证其他会话的上下文不受影响。

| 专项                   | 预期                                                           |
| ---------------------- | -------------------------------------------------------------- |
| AGY 同轮追加           | 运行中追加输入，当前轮次收到并响应，无重复投递                 |
| AGY 用量与定时续办     | 查询到当前账号额度，定时任务到期后回到原 BB 线程               |
| AGY 权限               | 只展示 Full access，不影响其他 Agent 的权限选择                |
| AGY 低版本或 Hook 失败 | 展示缺失能力和修复步骤，可用功能照常工作。修复后恢复对应能力   |
| Cursor 登录和模型选择  | 跳过引导后仍可登录，重新启动后能继续使用，实际对话采用所选模型 |
| Cursor Auto Review     | 新会话使用自动审查，需人工处理的工具请求在 BB 中可见           |

用干净环境和已有配置的环境分别验证安装与升级。

| 场景                                                  | 预期                                                 |
| ----------------------------------------------------- | ---------------------------------------------------- |
| 新装，只登录 AGY                                      | AGY 可选，Cursor 未登录不阻塞使用                    |
| 新装，只登录 Cursor SDK                               | Cursor 可用，无需安装 AGY 或 Cursor CLI              |
| 两者同时启用                                          | 分别对话，切换模型不串用配置                         |
| 手动关闭其中一个，再重启或升级                        | 关闭状态保持，另一个仍可用                           |
| 已有用户自定义接入                                    | 原配置和已有会话保留，提示如何切换                   |
| 无系统 Bun 等额外运行时、npm、Git，也无法访问依赖仓库 | 用随包组件完成本机初始化。账号登录和模型服务仍需网络 |
| 原有下载脚本                                          | 文件名和解压目录保持兼容，其他提供方的权限保持不变   |

## 可选插件

See the [optional plugin list](../scripts/fork-release/enhanced/README.md#optional-plugins). Enabling AGY or Cursor leaves these choices unchanged.

## 发布验证

See the [Antigravity conversation baseline and delivery evidence](antigravity-baseline.md) for offline fixtures, signed-in results, and the release evidence policy: releases containing Antigravity-affecting changes require fresh signed-in live evidence (recording artifact revision, host architecture, CLI version, and per-check results), while releases unaffected by Antigravity changes may reuse prior recorded evidence. See [release maintenance](fork-maintenance.md#antigravity-release-evidence).

The archive smoke checks the checksum, adapter versions, CLI and SDK conversation continuity with ACP providers on and off, and independent disablement across relocation. For live checks, use an isolated instance, an empty project and a signed-in account. These commands consume model quota. Put the archive’s `bin` first on PATH, unset `BB_CLI`, set `BB_SERVER_URL` to the test instance and supply the appropriate model IDs.

```sh
node scripts/fork-release/enhanced/live.mjs "$PROJECT" "$HOST" acp-agy "$AGY_MODEL"
node scripts/fork-release/enhanced/live.mjs "$PROJECT" "$HOST" acp-cursor-sdk "$CURSOR_MODEL"
```

在同一测试实例检查 Cursor 的 SDK 登录、模型选择与工具审批。重新启动后打开原会话，核对选中的模型和上下文。
