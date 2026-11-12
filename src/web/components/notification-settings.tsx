import { Bell, Volume2 } from "lucide-react";
import { disableAlerts, enableAlerts, useAlertState } from "../alert-runtime";
import { Button } from "./ui";

export function NotificationSettings() {
  const alerts = useAlertState();
  const notificationReady = alerts.notification === "granted", soundReady = alerts.sound === "ready";
  const summary = alerts.preparing ? "正在开启…" : !alerts.enabled ? "关闭"
    : notificationReady && soundReady ? "已开启" : notificationReady ? "仅系统通知" : soundReady ? "仅提示音" : "暂不可用";
  const tone = alerts.preparing ? "pending" : !alerts.enabled ? "off" : notificationReady && soundReady ? "ready" : "problem";
  const notification = notificationReady ? { value: "可用", detail: "", tone: "ready" }
    : alerts.notification === "denied" ? { value: "未授权", detail: "请在浏览器网站权限中允许通知。", tone: "problem" }
    : alerts.notification === "unsupported" ? { value: "不支持", detail: "当前浏览器不支持系统通知。", tone: "muted" }
    : alerts.notification === "unavailable" ? { value: "暂不可用", detail: "浏览器暂时无法发送系统通知。", tone: "problem" }
    : { value: "未授权", detail: "可重新尝试申请通知权限。", tone: "problem" };
  const sound = soundReady ? { value: "可用", detail: "", tone: "ready" }
    : alerts.sound === "unsupported" ? { value: "不支持", detail: "当前浏览器不支持提示音。", tone: "muted" }
    : alerts.sound === "unknown" ? { value: "待启用", detail: "浏览器需要你的操作才能启用声音，可点击“重新尝试”。", tone: "problem" }
    : { value: "暂不可用", detail: "可重新尝试启用声音。", tone: "problem" };
  const notificationPreview = notificationReady ? "浏览器已允许通知，开启提醒后生效。"
    : alerts.notification === "denied" ? "浏览器已阻止通知，开启后会尝试使用提示音。"
    : alerts.notification === "unsupported" ? notification.detail : "开启时申请浏览器通知权限。";
  const recoverable = alerts.enabled && (notification.tone === "problem" || sound.tone === "problem");
  const channels = [
    { name: "系统通知", icon: Bell, ...notification, preview: notificationPreview },
    { name: "提示音", icon: Volume2, ...sound, preview: "开启时会试听一次提示音。" },
  ];
  return <div className="notification-settings">
    <h3>通知</h3>
    <div className="notification-master">
      <div><strong>任务提醒</strong><p>任务交付或需要你处理时提醒。</p></div>
      <div className="notification-switch-value"><span className={`notification-summary is-${tone}`} role="status">{summary}</span>
        <button type="button" role="switch" aria-label="任务提醒" aria-checked={alerts.enabled} aria-busy={alerts.preparing}
          disabled={alerts.preparing} className="notification-toggle" title={alerts.enabled ? "关闭提醒" : "开启提醒"}
          onClick={() => { if (alerts.enabled) disableAlerts(); else void enableAlerts(); }}><i /></button>
      </div>
    </div>
    <section className="notification-channels" aria-label="提醒方式">
      <h4>提醒方式</h4>
      {alerts.preparing ? <p className="notification-pending">{alerts.notification === "default" ? "请完成浏览器通知授权，同时会试听一次提示音。" : "正在检查提醒方式，并尝试播放提示音。"}</p> : <ul>
        {channels.map((channel) => <li key={channel.name}><div className="notification-channel-copy"><channel.icon size={16} /><div><strong>{channel.name}</strong>
          {(!alerts.enabled || channel.detail) && <p>{alerts.enabled ? channel.detail : channel.preview}</p>}
        </div></div>{alerts.enabled && <span className={`notification-channel-state is-${channel.tone}`}>{channel.value}</span>}</li>)}
      </ul>}
    </section>
    {recoverable && (!alerts.preparing || alerts.sound !== "unknown") && <div className="notification-recovery">
      <p>{alerts.preparing ? "正在尝试启用提醒。" : !notificationReady && !soundReady ? "当前没有可用的提醒方式。" : "仍会通过可用的方式提醒。"}</p>
      <Button variant="outline" size="small" type="button" disabled={alerts.preparing} onClick={() => void enableAlerts()}
        title="重新尝试当前浏览器授权，并试听提示音">{alerts.preparing ? "正在尝试…" : "重新尝试"}</Button>
    </div>}
    {alerts.storageError && <p className="notification-storage" role="status">
      {alerts.storageError === "read"
        ? "无法读取保存的任务提醒选择，本次默认关闭。"
        : "此次选择未保存，刷新后可能恢复此前选择。"}
    </p>}
    <p className="notification-scope">选择保存在此浏览器和访问地址中，清除网站数据后恢复默认关闭；实际提醒仅在页面打开时生效。</p>
  </div>;
}
