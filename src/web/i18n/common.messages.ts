import { defineMessages } from "./index";

/** Shared language-setting labels stay recognizable in either locale. */
export const commonMessages = defineMessages(
  { language: "语言 / Language", followBrowser: "跟随浏览器 / Follow browser", chinese: "简体中文", english: "English", storageUnavailable: "无法保存语言设置；本次页面仍可切换语言。" },
  { language: "语言 / Language", followBrowser: "跟随浏览器 / Follow browser", chinese: "简体中文", english: "English", storageUnavailable: "Language settings could not be saved; you can still switch languages on this page." },
);
