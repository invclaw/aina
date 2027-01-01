import type { SettingsMessages } from "../../settings-messages";

const zhCnSettingsMessages: SettingsMessages = {
  "header.title": "设置",
  "sidebar.pluginsGroup": "插件",
  "sidebar.thisPhoneGroup": "当前手机",
  "sidebar.thisDeviceRow": "本机设置",
  "sidebar.archivedGroup": "归档",

  "search.placeholder": "搜索",
  "search.ariaLabel": "搜索设置",
  "search.clearAriaLabel": "清除设置搜索",
  "search.empty": "未找到匹配的设置项",
  "search.resultsAriaLabel": "设置搜索结果",
  "search.pluginSettingsContext": "插件设置",

  "pageDesc.aiServices":
    "为会话标题、提交说明与语音输入选择处理服务。“自动”优先使用 bb cloud，其次尝试其他可用服务；手动指定的服务将始终保持生效。",
  "pageDesc.devices": "让其他浏览器、手机与电脑登录到此 aina 服务端。",

  "nav.general": "通用",
  "nav.providers": "Agent 服务商",
  "nav.ai-services": "AI 服务",
  "nav.appearance": "外观",
  "nav.keyboard": "快捷键",
  "nav.browser": "浏览器",
  "nav.files": "文件",
  "nav.projects": "项目",
  "nav.machines": "机器",
  "nav.mobile": "移动端",
  "nav.devices": "已登录设备",
  "nav.environment-variables": "环境变量",
  "nav.updates": "版本更新",
  "nav.plugins": "已安装插件",
  "nav.marketplaces": "插件市场",
  "nav.experiments": "实验功能",
  "nav.community": "帮助与社区",
  "nav.archived": "已归档会话",

  "language.sectionTitle": "语言",
  "language.label": "显示语言",
  "language.description": "选择 aina 界面所使用的显示语言。",
  "language.system": "跟随系统（{language}）",
  "language.systemDescription": "自动匹配浏览器或操作系统的语言设置。",

  "threads.sectionTitle": "会话",
  "threads.navigateAfterCreate": "发起新会话后自动跳转打开",
  "threads.followUpLabel": "会话运行中按 Enter 的默认行为",
  "threads.followUpDescription": "当会话正在执行时，在输入框按下回车键的动作。",
  "threads.queue": "排队等待（Queue）",
  "threads.queueDescription":
    "按 Enter 追加后续消息并在 Agent 停下后运行；按 Command+Enter（Windows / Linux 为 Ctrl+Enter）即时引导当前运行。",
  "threads.steer": "即时引导（Steer）",
  "threads.steerDescription":
    "按 Enter 立即引导当前正在运行的轮次；按 Command+Enter（Windows / Linux 为 Ctrl+Enter）将消息加入排队。",
  "threads.askBeforeQuitting": "退出前询问确认",
  "threads.askBeforeQuittingDescription":
    "当退出桌面应用会导致本机 aina 服务端上正在工作的 Agent 停止时先询问确认（仅在当前窗口使用本机服务端时显示）。",
  "threads.archiveConfirmation": "会话归档确认",
  "threads.archiveConfirmationDescription":
    "归档包含未归档子会话的父会话前弹出确认提示。",
  "threads.keepHistoryAfterClear": "清理上下文后仍显示历史消息",
  "threads.keepHistoryAfterClearDescription":
    "清理前的消息仍保留在会话页面供你查阅，但不再发送给 Agent。",
  "threads.resumeAfterRestart": "重启后自动恢复中断的会话",
  "threads.resumeAfterRestartDescription":
    "在更新、崩溃或重启后恢复中断的会话，并告知 Agent 中断位置，排队消息随后继续发送。",
  "threads.summarizeShell": "自动折叠摘要终端读取命令",
  "threads.summarizeShellDescription":
    "为读取、列目录和搜索文件等终端命令展示简短摘要；关闭后显示原始命令文本并支持展开查看输出。",

  "links.sectionTitle": "链接",
  "links.openInAppBrowser": "在内置浏览器中打开链接",
  "links.openInAppBrowserDescription": "在 aina 应用内部直接打开网页链接。",
  "links.rewriteLocalhost": "重写 localhost 本地链接",

  "terminals.sectionTitle": "终端",
  "terminals.copyOnSelect": "选中即复制",
  "terminals.copyOnSelectDescription":
    "选中终端文本后自动复制并显示提示（不影响应用内其他区域的文本选择；Linux 中键粘贴独立使用主选区）。",

  "git.sectionTitle": "Git",
  "git.branchPrefixLabel": "新建分支前缀",
  "git.branchPrefixPlaceholder": "无前缀",
  "git.branchPrefixDescription":
    "aina 会为工作树自动创建的每个分支加上该前缀，例如 {example}。留空则不添加前缀。",
  "git.branchPrefixInvalid": "该前缀无法构成合法的 Git 分支名称。",

  "privacy.sectionTitle": "隐私与诊断",
  "privacy.streamerMode": "直播隐私模式",
  "privacy.streamerModeDescription":
    "在所有模型选择器中隐藏 config.json 配置的自定义模型，避免在屏幕共享时泄露。",
  "privacy.telemetry": "分享匿名使用数据",
  "privacy.telemetryDescription":
    "发送应用启动、引导进度和功能使用等匿名统计数据以帮助改进 aina。关闭后对该服务端立即生效。",
  "privacy.diagnostics": "显示诊断事件",
  "privacy.diagnosticsDescription":
    "展示服务商环境解析过程及未处理事件，便于排查问题。",

  "defaultApps.sectionTitle": "默认打开应用",
  "defaultApps.directoryDefault": "目录默认打开方式",
  "defaultApps.directoryEmpty": "当前没有可打开目录的本地应用。",
  "defaultApps.fileDefault": "文件默认打开方式",
  "defaultApps.fileEmpty": "当前没有可打开文件的本地应用。",
  "defaultApps.unavailable": "不可用",
  "defaultApps.connectFailed": "无法连接此设备上的 aina 本地助手",
  "defaultApps.localEditorLabel": "本地编辑器集成",
  "defaultApps.setupGuideLink": "配置指南",
  "defaultApps.deniedDesc":
    "浏览器拦截了对本机 aina 的访问。请在浏览器设置中允许此站点的本地网络访问权限，然后重新加载 aina。",
  "defaultApps.availableDesc":
    "aina 无法连接到本地编辑器助手。请确认本机已运行 bb 桌面端或 CLI 后重试；若已在运行，可能需要配置远程浏览器来源。",
  "defaultApps.promptDesc":
    "将当前浏览器连接到本机上的 aina 以自动发现已安装的编辑器。仅在你点击“启用”后才会连接本地助手，浏览器可能会请求本地网络权限。",
  "defaultApps.enable": "启用",
  "defaultApps.enabling": "正在启用…",
  "defaultApps.retry": "重试",
  "defaultApps.retrying": "正在重试…",
  "defaultApps.blocked": "已拦截",

  "appearance.themeSection": "主题",
  "appearance.themeLabel": "外观模式",
  "appearance.themeSystem": "跟随系统",
  "appearance.themeLight": "浅色",
  "appearance.themeDark": "深色",
  "appearance.paletteLabel": "配色方案",
  "appearance.paletteDescription":
    "配色方案会改变 aina 的整体界面及差异对比、文件预览中的语法高亮配色。你可以选择内置配色，或通过提示词自定义生成。",
  "appearance.createPalette": "新建配色",
  "appearance.faviconLabel": "网页图标颜色",
  "appearance.faviconDescription":
    "为浏览器标签页图标着色，便于区分不同的 aina 实例。",
  "appearance.color.default": "默认",
  "appearance.color.red": "红色",
  "appearance.color.orange": "橙色",
  "appearance.color.yellow": "黄色",
  "appearance.color.green": "绿色",
  "appearance.color.teal": "青色",
  "appearance.color.blue": "蓝色",
  "appearance.color.purple": "紫色",
  "appearance.color.pink": "粉色",
  "appearance.interfaceSection": "界面组件",

  "experiments.earlyAdopterBadge": "抢先体验",
  "experiments.earlyAdopterHeading": "加入抢先体验计划",
  "experiments.earlyAdopterDescription":
    "更早默认开启新的实验特性，帮助我们在正式面向所有用户发布前体验与打磨功能。可随时关闭；你手动切换过的实验开关会保留你的选择。",
  "experiments.compactExpiredCache.label": "恢复过期会话前提示压缩上下文",
  "experiments.compactExpiredCache.description":
    "当空闲会话累计超过 100k Token 且提示词缓存已过期时，输入框会在下次发送前建议先压缩上下文（适用于 Claude Code、Pi 等支持的服务商）。",
  "experiments.performanceDiagnostics.label": "服务端性能诊断",
  "experiments.performanceDiagnostics.description":
    "当服务端以 --perf-diagnostics 启动时采集 CPU 性能剖析与详细性能日志。关闭后停止采集，已保存的记录仍会保留。",
  "experiments.pluginUpdates.label": "插件更新管理",
  "experiments.pluginUpdates.description":
    "在“版本更新”页面列出可更新的插件，支持逐个或一键全部更新，并计入侧边栏更新角标。",
  "experiments.serverRoutes.label": "多服务端路由与设备登录",
  "experiments.serverRoutes.description":
    "各台机器会学习“设置 → 机器”中的所有连接路由（如 bb connect、Tailscale、局域网或自定义地址），并按优先级连接首个响应的路由。同时新增“设置 → 已登录设备”，供其他浏览器、手机与电脑扫码或输入配对码登录。关闭此项会一并关闭“要求登录”。",
  "experiments.inlineVisEmbedAssets.label": "在远程内联可视化中嵌入图片与资源",
  "experiments.inlineVisEmbedAssets.description":
    "HTML 内联可视化会一并携带引用的图片、样式表、脚本与媒体资源，确保通过 bb connect 远程访问时也能正常加载（资源较多或较大时加载会稍慢）。",
  "experiments.replyToThreads.label": "批量回复多个会话",
  "experiments.replyToThreads.description":
    "在侧边栏多选会话后选择“回复 N 个会话”，即可在同一个输入框向它们统一发送后续消息；运行中的会话会遵循你的默认回车行为排队或即时引导。",
  "experiments.bbHarness.label": "bb harness 内置智能体",
  "experiments.bbHarness.description":
    "直接运行在 aina 服务端内部并通过工具调度各台机器的智能体，无需指定项目或机器即可发起会话。开启后会在模型选择器中提供 bb harness（可在“设置 → 插件 → bb harness”登录模型服务商）；关闭期间已有会话仅可查阅、不可继续对话。",
  "experiments.mcpGateway.label": "MCP 连接网关",
  "experiments.mcpGateway.description":
    "只需将 MCP 服务连接到 aina 一次，所有智能体即可调用其工具。可通过 bb mcp-gateway 管理连接；API Key 等请求头将加密存储在该服务端，保存后不再明文显示。",
  "experiments.sidebarPagination.label": "侧边栏分页加载",
  "experiments.sidebarPagination.description":
    "在桌面端与移动端使用默认排序和分组时，分页按需加载自定义会话列表（置顶会话始终完整显示）。",
  "experiments.sessionAutoSync.label": "会话自动同步",
  "experiments.sessionAutoSync.description":
    "在智能体自己的应用里继续对话时，让已导入的会话保持最新。aina 会监听智能体的会话目录，并把新增的轮次追加到已导入的会话。关闭后，可在会话标题栏或通过 bb provider import sync 手动同步。",
  "experiments.serverMove.label": "服务端迁移",
  "experiments.serverMove.description":
    "支持在“设置 → 机器”中将 aina 服务端迁移到另一台机器，并通过 bb server 导出或导入服务端数据。",

  "community.helpTitle": "帮助",
  "community.setupGuideLabel": "新手引导",
  "community.setupGuideDescription":
    "重新运行连接 Agent、添加项目、挑选插件与跨设备设置的首次使用向导。",
  "community.showSetupGuide": "重新运行新手引导",
  "community.reportBugLabel": "反馈问题",
  "community.reportBugDescription": "前往 GitHub 提交问题反馈或功能建议。",
  "community.communityTitle": "社区",
  "community.discordDescription":
    "加入官方 Discord 获取帮助、反馈体验与更新动态。",
  "community.joinDiscord": "加入 Discord",
  "community.githubDescription": "查看 aina 项目的源代码、Issue 与发布版本。",
  "community.viewOnGithub": "前往 GitHub",
};

export default zhCnSettingsMessages;
