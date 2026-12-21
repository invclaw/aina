import type { ComposerMessages } from "../i18n.js";
import zhCN from "./zh-CN.json";
import zhTW from "./zh-TW.json";

export const COMPOSER_LOCALE_CATALOGS = {
  "zh-CN": zhCN,
  "zh-TW": zhTW,
} satisfies Readonly<Record<string, Partial<ComposerMessages>>>;
