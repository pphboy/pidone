import { useId } from "react";
import { useI18n } from "../i18n";
import { appearanceMessages as m } from "../i18n/appearance.messages";
import { themePreferences, useWorkbenchTheme } from "../theme";
import "./appearance-settings.css";

/** A decorative workbench thumbnail, not a live preview of project data. */
function WorkbenchSample({ dark }: { dark: boolean }) {
  return <svg className="appearance-mini" data-tone={dark ? "dark" : "light"} viewBox="0 0 180 98" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <rect className="mini-workspace" width="180" height="98" />
    <path className="mini-surface" d="M-1-1H181V14H13V99H-1Z" />
    <rect className="mini-brand" x="6" y="5" width="5" height="5" rx="1" />
    <rect className="mini-ink" x="16" y="5" width="22" height="4" rx="2" />
    <circle className="mini-ink" cx="170" cy="7" r="2.5" />
    {[23, 35, 47].map(y => <rect key={y} className="mini-ink" x="4" y={y} width="5" height="5" rx="1" />)}
    {[20, 72, 124].map((x, column) => <g key={x} transform={`translate(${x} 0)`}>
      <circle className={column === 1 ? "mini-active" : "mini-ink"} cx="3" cy="24" r="2.4" />
      <rect className="mini-ink" x="10" y="22" width="21" height="3" rx="1.5" />
      {(column === 2 ? [32] : [32, 66]).map(y => <g key={y} transform={`translate(0 ${y})`}>
        <rect className="mini-surface" width="46" height="28" rx="3" />
        <rect className="mini-ink" x="5" y="6" width="30" height="3" rx="1.5" />
        <rect className="mini-tag" x="5" y="13" width="17" height="6" rx="1.5" />
        <rect className="mini-line" x="5" y="22" width="33" height="2" rx="1" />
      </g>)}
    </g>)}
  </svg>;
}

export function AppearanceSettings() {
  const { t } = useI18n();
  const { preference, scheme, storageAvailable, setPreference } = useWorkbenchTheme();
  const scopeId = useId();
  return <div className="appearance-settings">
    <fieldset aria-describedby={scopeId}>
      <legend>{t(m, "theme")}</legend>
      <p id={scopeId} className="appearance-scope">{t(m, "scope")}</p>
      <div className="appearance-choices">
        {themePreferences.map(value => <label className="appearance-choice" key={value}>
          <span className="appearance-sample" aria-hidden="true">
            <WorkbenchSample dark={value === "dark"} />
            {value === "auto" && <WorkbenchSample dark />}
          </span>
          <span className="appearance-label">
            <input type="radio" name={scopeId} value={value} checked={preference === value} onChange={() => setPreference(value)} />
            <span>{t(m, value)}</span>
          </span>
        </label>)}
      </div>
    </fieldset>
    <p className="appearance-current" role="status">{t(m, preference === "auto" ? "following" : "fixed", { theme: t(m, scheme) })}</p>
    <div role="status">{!storageAvailable && <p className="appearance-storage">{t(m, "storageUnavailable")}</p>}</div>
  </div>;
}
