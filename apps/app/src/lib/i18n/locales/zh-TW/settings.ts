import type { SettingsMessages } from "../../settings-messages";

const zhTwSettingsMessages: SettingsMessages = {
  "header.title": "設定",
  "sidebar.pluginsGroup": "外掛",
  "sidebar.thisPhoneGroup": "目前手機",
  "sidebar.thisDeviceRow": "本機設定",
  "sidebar.archivedGroup": "封存",

  "search.placeholder": "搜尋",
  "search.ariaLabel": "搜尋設定",
  "search.clearAriaLabel": "清除設定搜尋",
  "search.empty": "找不到符合的設定項目",
  "search.resultsAriaLabel": "設定搜尋結果",
  "search.pluginSettingsContext": "外掛設定",

  "pageDesc.aiServices":
    "為對話標題、提交訊息與語音輸入選擇處理服務。「自動」優先使用 bb cloud，其次嘗試其他可用服務；手動指定的服務將持續生效。",
  "pageDesc.devices": "讓其他瀏覽器、手機與電腦登入此 aina 伺服器。",

  "nav.general": "一般",
  "nav.providers": "Agent 服務商",
  "nav.ai-services": "AI 服務",
  "nav.appearance": "外觀",
  "nav.keyboard": "快捷鍵",
  "nav.browser": "瀏覽器",
  "nav.files": "檔案",
  "nav.projects": "專案",
  "nav.machines": "電腦",
  "nav.mobile": "行動裝置",
  "nav.devices": "已登入裝置",
  "nav.environment-variables": "環境變數",
  "nav.updates": "版本更新",
  "nav.plugins": "已安裝外掛",
  "nav.marketplaces": "外掛市集",
  "nav.experiments": "實驗功能",
  "nav.community": "說明與社群",
  "nav.archived": "已封存對話",

  "language.sectionTitle": "語言",
  "language.label": "顯示語言",
  "language.description": "選擇 aina 介面所使用的顯示語言。",
  "language.system": "跟隨系統（{language}）",
  "language.systemDescription": "自動比對瀏覽器或作業系統的語言設定。",

  "threads.sectionTitle": "對話",
  "threads.navigateAfterCreate": "發起新對話後自動跳轉開啟",
  "threads.followUpLabel": "對話執行中按 Enter 的預設行為",
  "threads.followUpDescription":
    "當對話正在執行時，在輸入框按下 Enter 鍵的動作。",
  "threads.queue": "排隊等待（Queue）",
  "threads.queueDescription":
    "按 Enter 加入後續訊息並在 Agent 停下後執行；按 Command+Enter（Windows / Linux 為 Ctrl+Enter）即時引導目前執行。",
  "threads.steer": "即時引導（Steer）",
  "threads.steerDescription":
    "按 Enter 立即引導目前正在執行的輪次；按 Command+Enter（Windows / Linux 為 Ctrl+Enter）將訊息加入排隊。",
  "threads.askBeforeQuitting": "結束前詢問確認",
  "threads.askBeforeQuittingDescription":
    "當結束桌面應用程式會導致本機 aina 伺服器上正在工作的 Agent 停止時先詢問確認（僅在目前視窗使用本機伺服器時顯示）。",
  "threads.archiveConfirmation": "對話封存確認",
  "threads.archiveConfirmationDescription":
    "封存包含未封存子對話的父對話前彈出確認提示。",
  "threads.keepHistoryAfterClear": "清除上下文後仍顯示歷史訊息",
  "threads.keepHistoryAfterClearDescription":
    "清除前的訊息仍保留在對話頁面供你查閱，但不再傳送給 Agent。",
  "threads.resumeAfterRestart": "重新啟動後自動恢復中斷的對話",
  "threads.resumeAfterRestartDescription":
    "在更新、當機或重新啟動後恢復中斷的對話，並告知 Agent 中斷位置，排隊訊息隨後繼續傳送。",
  "threads.summarizeShell": "自動摺疊摘要終端機讀取指令",
  "threads.summarizeShellDescription":
    "為讀取、列出目錄和搜尋檔案等終端機指令顯示簡短摘要；關閉後顯示原始指令文字並支援展開檢視輸出。",

  "links.sectionTitle": "連結",
  "links.openInAppBrowser": "在內建瀏覽器中開啟連結",
  "links.openInAppBrowserDescription": "在 aina 應用程式內部直接開啟網頁連結。",
  "links.rewriteLocalhost": "改寫 localhost 本機連結",

  "terminals.sectionTitle": "終端機",
  "terminals.copyOnSelect": "選取即複製",
  "terminals.copyOnSelectDescription":
    "選取終端機文字後自動複製並顯示通知（不影響應用程式內其他區域的文字選取；Linux 中鍵貼上獨立使用主選取區）。",

  "git.sectionTitle": "Git",
  "git.branchPrefixLabel": "新分支前綴",
  "git.branchPrefixPlaceholder": "無前綴",
  "git.branchPrefixDescription":
    "aina 會為工作樹自動建立的每個分支加上此前綴，例如 {example}。留空則不加上前綴。",
  "git.branchPrefixInvalid": "此前綴無法構成有效的 Git 分支名稱。",

  "privacy.sectionTitle": "隱私與診斷",
  "privacy.streamerMode": "直播隱私模式",
  "privacy.streamerModeDescription":
    "在所有模型選擇器中隱藏 config.json 設定的自訂模型，避免在螢幕分享時外洩。",
  "privacy.telemetry": "分享匿名使用資料",
  "privacy.telemetryDescription":
    "傳送應用程式啟動、設定進度與功能使用等匿名統計資料以協助改進 aina。關閉後對此伺服器立即生效。",
  "privacy.diagnostics": "顯示診斷事件",
  "privacy.diagnosticsDescription":
    "顯示服務商環境解析過程與未處理事件，方便疑難排解。",

  "defaultApps.sectionTitle": "預設開啟應用程式",
  "defaultApps.directoryDefault": "目錄預設開啟方式",
  "defaultApps.directoryEmpty": "目前沒有可開啟目錄的本機應用程式。",
  "defaultApps.fileDefault": "檔案預設開啟方式",
  "defaultApps.fileEmpty": "目前沒有可開啟檔案的本機應用程式。",
  "defaultApps.unavailable": "無法使用",
  "defaultApps.connectFailed": "無法連線至此裝置上的 aina 本機小幫手",
  "defaultApps.localEditorLabel": "本機編輯器整合",
  "defaultApps.setupGuideLink": "設定指南",
  "defaultApps.deniedDesc":
    "瀏覽器封鎖了對本機 aina 的存取。請在瀏覽器設定中允許此網站的區域網路存取權限，然後重新載入 aina。",
  "defaultApps.availableDesc":
    "aina 無法連線至本機編輯器小幫手。請確認本機已執行 bb 桌面版或 CLI 後重試；若已在執行，可能需要設定遠端瀏覽器來源。",
  "defaultApps.promptDesc":
    "將目前瀏覽器連線至本機上的 aina 以自動探索已安裝的編輯器。僅在你選擇「啟用」後才會聯絡本機小幫手，瀏覽器可能會要求區域網路權限。",
  "defaultApps.enable": "啟用",
  "defaultApps.enabling": "正在啟用…",
  "defaultApps.retry": "重試",
  "defaultApps.retrying": "正在重試…",
  "defaultApps.blocked": "已封鎖",

  "appearance.themeSection": "主題",
  "appearance.themeLabel": "外觀模式",
  "appearance.themeSystem": "跟隨系統",
  "appearance.themeLight": "淺色",
  "appearance.themeDark": "深色",
  "appearance.paletteLabel": "配色方案",
  "appearance.paletteDescription":
    "配色方案會改變 aina 的整體介面及差異對比、檔案預覽中的語法突顯色彩。你可以選擇內建配色，或透過提示詞自訂產生。",
  "appearance.createPalette": "建立配色",
  "appearance.faviconLabel": "網頁圖示顏色",
  "appearance.faviconDescription":
    "為瀏覽器分頁圖示著色，方便區分不同的 aina 執行個體。",
  "appearance.color.default": "預設",
  "appearance.color.red": "紅色",
  "appearance.color.orange": "橘色",
  "appearance.color.yellow": "黃色",
  "appearance.color.green": "綠色",
  "appearance.color.teal": "青色",
  "appearance.color.blue": "藍色",
  "appearance.color.purple": "紫色",
  "appearance.color.pink": "粉紅色",
  "appearance.interfaceSection": "介面元件",

  "experiments.earlyAdopterBadge": "搶先體驗",
  "experiments.earlyAdopterHeading": "加入搶先體驗計畫",
  "experiments.earlyAdopterDescription":
    "更早預設開啟新的實驗功能，協助我們在正式向所有人推出前搶先試用並打磨體驗。可隨時關閉；你手動切換過的實驗開關會保留你的選擇。",
  "experiments.compactExpiredCache.label": "恢復過期工作階段前提示壓縮上下文",
  "experiments.compactExpiredCache.description":
    "當閒置對話累計超過 100k Token 且提示詞快取已過期時，輸入框會在下次傳送前建議先壓縮上下文（適用於 Claude Code、Pi 等支援的服務商）。",
  "experiments.performanceDiagnostics.label": "伺服器效能診斷",
  "experiments.performanceDiagnostics.description":
    "當伺服器以 --perf-diagnostics 啟動時收集 CPU 效能剖析與詳細效能日誌。關閉後停止收集，已儲存的剖析紀錄仍會保留。",
  "experiments.pluginUpdates.label": "外掛更新管理",
  "experiments.pluginUpdates.description":
    "在「版本更新」頁面列出可更新的外掛，支援逐一或一鍵全部更新，並計入側邊欄更新徽章。",
  "experiments.serverRoutes.label": "多伺服器路由與裝置登入",
  "experiments.serverRoutes.description":
    "各台電腦會學習「設定 → 電腦」中的所有連線路由（如 bb connect、Tailscale、區域網路或自訂位址），並依優先順序連線至首個回應的路由。同時新增「設定 → 已登入裝置」，供其他瀏覽器、手機與電腦掃碼或輸入配對碼登入。關閉此項也會一併關閉「要求登入」。",
  "experiments.inlineVisEmbedAssets.label": "在遠端內嵌視覺化中載入圖片與資源",
  "experiments.inlineVisEmbedAssets.description":
    "HTML 內嵌視覺化會一併攜帶引用的圖片、樣式表、指令碼與媒體資源，確保透過 bb connect 遠端存取時也能正常顯示（資源較多或較大時載入會稍慢）。",
  "experiments.replyToThreads.label": "批次回覆多個對話",
  "experiments.replyToThreads.description":
    "在側邊欄多選對話後選擇「回覆 N 個對話」，即可在同一個輸入框向它們統一傳送後續訊息；執行中的對話會依你的預設 Enter 行為排隊或即時引導。",
  "experiments.bbHarness.label": "bb harness 內建代理",
  "experiments.bbHarness.description":
    "直接執行於 aina 伺服器內部並透過工具調度各台電腦的代理，無需指定專案或電腦即可發起對話。開啟後會在模型選擇器中提供 bb harness（可在「設定 → 外掛 → bb harness」登入模型服務商）；關閉期間既有對話僅可查閱、不可繼續對話。",
  "experiments.mcpGateway.label": "MCP 連線閘道",
  "experiments.mcpGateway.description":
    "只需將 MCP 伺服器連接至 aina 一次，所有代理即可呼叫其工具。可透過 bb mcp-gateway 管理連線；API Key 等標頭值將加密儲存於此伺服器，儲存後不再明文顯示。",
  "experiments.sidebarPagination.label": "側邊欄分頁載入",
  "experiments.sidebarPagination.description":
    "在桌面版與行動版使用預設排序和分組時，分頁按需載入自訂對話清單（釘選對話始終完整顯示）。",
  "experiments.sessionAutoSync.label": "對話自動同步",
  "experiments.sessionAutoSync.description":
    "在代理自己的應用程式中繼續對話時，讓已匯入的對話保持最新。aina 會監看代理的對話目錄，並將新增的回合附加到已匯入的對話。關閉後，可在對話標題列或透過 bb provider import sync 手動同步。",
  "experiments.serverMove.label": "伺服器轉移",
  "experiments.serverMove.description":
    "支援在「設定 → 電腦」中將 aina 伺服器轉移至另一台電腦，並透過 bb server 匯出或匯入伺服器資料。",

  "community.helpTitle": "說明",
  "community.setupGuideLabel": "新手引導",
  "community.setupGuideDescription":
    "重新執行連接 Agent、新增專案、挑選外掛與跨裝置設定的首次使用精靈。",
  "community.showSetupGuide": "重新執行新手引導",
  "community.reportBugLabel": "回報問題",
  "community.reportBugDescription": "前往 GitHub 提交問題回報或功能建議。",
  "community.communityTitle": "社群",
  "community.discordDescription":
    "加入官方 Discord 取得協助、回饋體驗與更新動態。",
  "community.joinDiscord": "加入 Discord",
  "community.githubDescription": "檢視 aina 專案的原始碼、Issue 與發佈版本。",
  "community.viewOnGithub": "前往 GitHub",
};

export default zhTwSettingsMessages;
