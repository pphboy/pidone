import { useRef, useState } from "react";
import { Folder, Terminal } from "lucide-react";
import { useI18n } from "../i18n";
import { settingsMessages as m } from "../i18n/settings.messages";
import { ExportSettings } from "./export-settings";
import { LogsSettings } from "./logs-settings";

export function DiagnosticsSettings() {
  const { t } = useI18n();
  const [active, setActive] = useState<"tasks" | "logs">("tasks");
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const tabs = ["tasks", "logs"] as const;
  return <div className="diagnostics-settings">
    <header className="diagnostics-intro"><h2>{t(m, "diagnostics")}</h2><p>{t(m, "diagnosticsScope")}</p></header>
    <div className="diagnostics-tabs" role="tablist" aria-label={t(m, "diagnosticsTabs")}>
      {tabs.map((tab, index) => <button key={tab} type="button" role="tab" id={`diagnostics-tab-${tab}`}
        aria-controls={`diagnostics-panel-${tab}`} aria-selected={active === tab} tabIndex={active === tab ? 0 : -1}
        ref={element => { buttons.current[index] = element; }} onClick={() => setActive(tab)} onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
          setActive(tabs[next]!); buttons.current[next]?.focus();
        }}>{tab === "tasks" ? <Folder size={15} aria-hidden="true" /> : <Terminal size={15} aria-hidden="true" />}{t(m, tab === "tasks" ? "taskRecords" : "serviceLogs")}</button>)}
    </div>
    <section className="diagnostics-panel" role="tabpanel" id="diagnostics-panel-tasks" aria-labelledby="diagnostics-tab-tasks" hidden={active !== "tasks"}><ExportSettings /></section>
    <section className="diagnostics-panel" role="tabpanel" id="diagnostics-panel-logs" aria-labelledby="diagnostics-tab-logs" hidden={active !== "logs"}>{active === "logs" && <LogsSettings />}</section>
  </div>;
}
