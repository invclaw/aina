# Linux x64 和 ARM64 默认提供增强版

每个新 Release 为 Linux x64 和 ARM64 各提供一个包，使用 `bb-<tag>-linux-<arch>.tar.gz` 和同名解压目录，保留以往 Release 供回退。[增强版](../../GLOSSARY.md)面向在同一台 Linux 机器上运行 BB 和 Agent 的用户。用户可分别启用 AGY 和 Cursor。其他个人定制插件只提供可选清单。

## 安装与升级

增强版随包提供经过验证的适配器、运行时和必要插件，自动处理 Hook 和配置。下载包会更大，但安装时无需再从 GitHub 或 npm 拉取依赖。增强组件随 BB 增强版一起升级。

## 首次使用

- **AGY** 由用户安装并登录官方 CLI。增强版启动时自动识别本机的 AGY 并配置增强功能。
- **Cursor** 使用 Cursor SDK 登录。增强版识别到 SDK 登录后自动启用，未登录时提供登录入口。用户无需安装或登录 `cursor-agent`。

## 保留用户选择

Users can disable Antigravity and Cursor independently. Preserve these choices across restarts, detection and upgrades. [ADR 0006](0006-single-antigravity-provider.md) supersedes the original AGY launcher selection policy.

## 能力与故障处理

[交付计划](../enhanced-distribution.md)列出两个 Agent 各自的功能和验收条件。AGY 增强保留 Full access，Cursor 保留 Auto Review。某项能力不可用时保留其余可用功能，并向用户展示原因和修复方法。
