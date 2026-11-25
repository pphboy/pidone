import { defineMessages } from "./index";

export const notificationSettingsMessages = defineMessages({
  enabling: "正在开启…", off: "关闭", on: "已开启", notificationOnly: "仅系统通知", soundOnly: "仅提示音", unavailable: "暂不可用",
  available: "可用", denied: "未授权", unsupported: "不支持", pending: "待启用",
  allow: "请在浏览器网站权限中允许通知。", noNotifications: "当前浏览器不支持系统通知。", temporarilyUnavailable: "浏览器暂时无法发送系统通知。", retryPermission: "可重新尝试申请通知权限。",
  noSound: "当前浏览器不支持提示音。", activateSound: "浏览器需要你的操作才能启用声音，可点击“重新尝试”。", retrySound: "可重新尝试启用声音。",
  allowedPreview: "浏览器已允许通知，开启提醒后生效。", blockedPreview: "浏览器已阻止通知，开启后会尝试使用提示音。", requestPreview: "开启时申请浏览器通知权限。", soundPreview: "开启时会试听一次提示音。",
  system: "系统通知", sound: "提示音", title: "通知", alerts: "任务提醒", description: "任务交付或需要你处理时提醒。", disable: "关闭提醒", enable: "开启提醒", channels: "提醒方式",
  authorize: "请完成浏览器通知授权，同时会试听一次提示音。", checking: "正在检查提醒方式，并尝试播放提示音。", trying: "正在尝试启用提醒。", none: "当前没有可用的提醒方式。", remaining: "仍会通过可用的方式提醒。", retryTitle: "重新尝试当前浏览器授权，并试听提示音", retrying: "正在尝试…", retry: "重新尝试",
  readError: "无法读取保存的任务提醒选择，本次默认关闭。", writeError: "此次选择未保存，刷新后可能恢复此前选择。", scope: "选择保存在此浏览器和访问地址中，清除网站数据后恢复默认关闭；实际提醒仅在页面打开时生效。",
}, {
  enabling: "Enabling…", off: "Off", on: "On", notificationOnly: "System notifications only", soundOnly: "Sound only", unavailable: "Unavailable",
  available: "Available", denied: "Not authorized", unsupported: "Not supported", pending: "Awaiting activation",
  allow: "Allow notifications in your browser's site permissions.", noNotifications: "This browser does not support system notifications.", temporarilyUnavailable: "The browser cannot send system notifications right now.", retryPermission: "You can retry requesting notification permission.",
  noSound: "This browser does not support alert sounds.", activateSound: "Your browser needs an interaction to enable sound. Select Retry.", retrySound: "You can retry enabling sound.",
  allowedPreview: "Notifications are allowed and will work when alerts are enabled.", blockedPreview: "Notifications are blocked; sound will be attempted instead.", requestPreview: "Browser notification permission will be requested when enabled.", soundPreview: "A sound will play when enabled.",
  system: "System notifications", sound: "Sound", title: "Notifications", alerts: "Task alerts", description: "Get alerted when a task is delivered or needs your attention.", disable: "Disable alerts", enable: "Enable alerts", channels: "Alert channels",
  authorize: "Complete the browser notification permission request; a sound will also play.", checking: "Checking alert channels and attempting to play a sound.", trying: "Trying to enable alerts.", none: "No alert channels are currently available.", remaining: "Available channels will still be used.", retryTitle: "Retry browser permission and play a test sound", retrying: "Trying…", retry: "Retry",
  readError: "Could not read your saved task alert preference; alerts are off for now.", writeError: "This choice was not saved and may revert after refreshing.", scope: "This choice is saved for this browser and address. Clearing site data turns alerts off. Alerts only work while this page is open.",
});
