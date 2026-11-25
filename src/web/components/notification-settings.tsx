import { Bell, Volume2 } from "lucide-react";
import { disableAlerts, enableAlerts, useAlertState } from "../alert-runtime";
import { useI18n } from "../i18n";
import { notificationSettingsMessages as m } from "../i18n/notification-settings.messages";
import { Button } from "./ui";

export function NotificationSettings() {
  const { t } = useI18n();
  const alerts = useAlertState();
  const notificationReady = alerts.notification === "granted", soundReady = alerts.sound === "ready";
  const summary = alerts.preparing ? t(m, "enabling") : !alerts.enabled ? t(m, "off")
    : notificationReady && soundReady ? t(m, "on") : notificationReady ? t(m, "notificationOnly") : soundReady ? t(m, "soundOnly") : t(m, "unavailable");
  const tone = alerts.preparing ? "pending" : !alerts.enabled ? "off" : notificationReady && soundReady ? "ready" : "problem";
  const notification = notificationReady ? { value: t(m, "available"), detail: "", tone: "ready" }
    : alerts.notification === "denied" ? { value: t(m, "denied"), detail: t(m, "allow"), tone: "problem" }
    : alerts.notification === "unsupported" ? { value: t(m, "unsupported"), detail: t(m, "noNotifications"), tone: "muted" }
    : alerts.notification === "unavailable" ? { value: t(m, "unavailable"), detail: t(m, "temporarilyUnavailable"), tone: "problem" }
    : { value: t(m, "denied"), detail: t(m, "retryPermission"), tone: "problem" };
  const sound = soundReady ? { value: t(m, "available"), detail: "", tone: "ready" }
    : alerts.sound === "unsupported" ? { value: t(m, "unsupported"), detail: t(m, "noSound"), tone: "muted" }
    : alerts.sound === "unknown" ? { value: t(m, "pending"), detail: t(m, "activateSound"), tone: "problem" }
    : { value: t(m, "unavailable"), detail: t(m, "retrySound"), tone: "problem" };
  const notificationPreview = notificationReady ? t(m, "allowedPreview")
    : alerts.notification === "denied" ? t(m, "blockedPreview")
    : alerts.notification === "unsupported" ? notification.detail : t(m, "requestPreview");
  const recoverable = alerts.enabled && (notification.tone === "problem" || sound.tone === "problem");
  const channels = [
    { name: t(m, "system"), icon: Bell, ...notification, preview: notificationPreview },
    { name: t(m, "sound"), icon: Volume2, ...sound, preview: t(m, "soundPreview") },
  ];
  return <div className="notification-settings">
    <h3>{t(m, "title")}</h3>
    <div className="notification-master">
      <div><strong>{t(m, "alerts")}</strong><p>{t(m, "description")}</p></div>
      <div className="notification-switch-value"><span className={`notification-summary is-${tone}`} role="status">{summary}</span>
        <button type="button" role="switch" aria-label={t(m, "alerts")} aria-checked={alerts.enabled} aria-busy={alerts.preparing}
          disabled={alerts.preparing} className="notification-toggle" title={t(m, alerts.enabled ? "disable" : "enable")}
          onClick={() => { if (alerts.enabled) disableAlerts(); else void enableAlerts(); }}><i /></button>
      </div>
    </div>
    <section className="notification-channels" aria-label={t(m, "channels")}>
      <h4>{t(m, "channels")}</h4>
      {alerts.preparing ? <p className="notification-pending">{t(m, alerts.notification === "default" ? "authorize" : "checking")}</p> : <ul>
        {channels.map((channel) => <li key={channel.name}><div className="notification-channel-copy"><channel.icon size={16} /><div><strong>{channel.name}</strong>
          {(!alerts.enabled || channel.detail) && <p>{alerts.enabled ? channel.detail : channel.preview}</p>}
        </div></div>{alerts.enabled && <span className={`notification-channel-state is-${channel.tone}`}>{channel.value}</span>}</li>)}
      </ul>}
    </section>
    {recoverable && (!alerts.preparing || alerts.sound !== "unknown") && <div className="notification-recovery">
      <p>{t(m, alerts.preparing ? "trying" : !notificationReady && !soundReady ? "none" : "remaining")}</p>
      <Button variant="outline" size="small" type="button" disabled={alerts.preparing} onClick={() => void enableAlerts()}
        title={t(m, "retryTitle")}>{t(m, alerts.preparing ? "retrying" : "retry")}</Button>
    </div>}
    {alerts.storageError && <p className="notification-storage" role="status">
      {t(m, alerts.storageError === "read" ? "readError" : "writeError")}
    </p>}
    <p className="notification-scope">{t(m, "scope")}</p>
  </div>;
}
