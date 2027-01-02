import { defineMessages } from "./index";

export const appearanceMessages = defineMessages({
  appearance: "外观", theme: "主题", auto: "跟随系统", light: "浅色", dark: "暗色",
  scope: "此浏览器中，同一访问地址下的首页和所有项目共用此主题。",
  following: "当前为{theme}，随系统自动切换。",
  fixed: "已固定为{theme}，不随系统变化。",
  storageUnavailable: "无法在浏览器中记住主题。改选仅在当前页面有效。",
}, {
  appearance: "Appearance", theme: "Theme", auto: "Follow system", light: "Light", dark: "Dark",
  scope: "The home page and all projects at this address share this theme in your browser.",
  following: "Current theme: {theme}. Changes with your system.",
  fixed: "Current theme: {theme}. Does not change with your system.",
  storageUnavailable: "Your browser couldn’t remember the theme. Changes apply only to this page.",
});
