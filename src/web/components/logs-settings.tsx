import React, { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { settingsMessages as m } from "../i18n/settings.messages";
import { Button } from "./ui";

export function LogsSettings() {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [exportError, setExportError] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [revision, setRevision] = useState(0);
  const output = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState("loading");
    void fetch("/api/logs/tail", { signal: controller.signal, cache: "no-store" }).then(async response => {
      if (!response.ok) throw new Error("Log read failed");
      const value = await response.text();
      if (!controller.signal.aborted) { setText(value); setIncomplete(response.headers.has("X-Log-Capture-Incomplete")); setState("ready"); }
    }).catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [revision]);
  useEffect(() => {
    if (state === "ready" && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [state, text]);

  const download = async () => {
    setExportError(false); setExporting(true);
    try {
      const response = await fetch("/api/logs/export", { method: "HEAD", cache: "no-store" });
      if (response.headers.has("X-Log-Capture-Incomplete")) setIncomplete(true);
      if (!response.ok) throw new Error("Log export unavailable");
      // The GET response names the file; HEAD only checks availability.
      const link = document.createElement("a");
      link.href = "/api/logs/export"; link.download = "";
      document.body.appendChild(link); link.click(); link.remove();
    } catch { setExportError(true); }
    finally { setExporting(false); }
  };
  return <div className="logs-settings">
    <p>{t(m, "logScope")}</p>
    <div className="logs-settings-heading"><h3>{t(m, "logRecent")}</h3>
      <Button type="button" variant="outline" size="small" disabled={state === "loading"} onClick={() => setRevision(value => value + 1)}>{t(m, "logRefresh")}</Button>
    </div>
    {incomplete && <p className="model-settings-error" role="alert">{t(m, "logIncomplete")}</p>}
    {exportError && <p className="model-settings-error" role="alert">{t(m, "logExportError")}</p>}
    {state === "loading" ? <p role="status">{t(m, "logLoading")}</p> : state === "error" ? <p className="model-settings-error" role="alert">{t(m, "logReadError")}</p> : text ?
      <pre ref={output} className="logs-output" tabIndex={0} aria-label={t(m, "serviceLogs")}>{text}</pre> : <p role="status">{t(m, "logEmpty")}</p>}
    <footer className="logs-settings-footer"><span>{t(m, "logFormat")}</span><Button type="button" variant="primary" size="small" disabled={exporting} onClick={() => void download()}>{t(m, "logExport")}</Button></footer>
  </div>;
}
