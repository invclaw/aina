import type { SubthreadManagerMessages } from "../i18n.js";
import zhCN from "./zh-CN.json";
import zhTW from "./zh-TW.json";

export const SUBTHREAD_MANAGER_LOCALE_CATALOGS = {
  "zh-CN": zhCN,
  "zh-TW": zhTW,
} satisfies Readonly<Record<string, Partial<SubthreadManagerMessages>>>;
