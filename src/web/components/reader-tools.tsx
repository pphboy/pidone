import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { defineMessages, useI18n } from "../i18n";
import "./reader-tools.css";

const messages = defineMessages(
  { zoom: "内容比例", reset: "恢复 100%" },
  { zoom: "Content zoom", reset: "Reset to 100%" },
);
export const READER_ZOOM_LEVELS = [75, 90, 100, 110, 125, 150] as const;
export function useReaderZoom(initial = 100) {
  const [zoom, setZoom] = useState<number>(initial);
  return { zoom, setZoom };
}
/** A single synchronous transient state shared by the host's menus. */
export function useReaderMenu() {
  const [active, setActive] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const zoomTriggerRef = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLButtonElement | null>(null);
  const set = useCallback((value: string | null, trigger?: HTMLButtonElement) => {
    returnTo.current = trigger ?? null;
    activeRef.current = value;
    setActive(value);
  }, []);
  const close = useCallback(() => {
    const current = activeRef.current;
    if (!current) return false;
    const target = returnTo.current ?? (current === "zoom" ? zoomTriggerRef : triggerRef).current;
    set(null);
    target?.focus({ preventScroll: true });
    return true;
  }, [set]);
  return { open: active === "more", setOpen: (value: boolean) => set(value ? "more" : null), triggerRef, zoomTriggerRef, active, set, close };
}
type ReaderMenu = ReturnType<typeof useReaderMenu>;
/** Manual top-layer popovers remain descendants of their dialog while escaping clipping. */
export function ReaderPopover({ open, triggerRef, children, onClose, className = "" }: { open: boolean; triggerRef: React.RefObject<HTMLButtonElement | null>; children: ReactNode; onClose: () => boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    const trigger = triggerRef.current;
    if (!panel || !trigger) return;
    if (!open) { if (panel.matches(":popover-open")) panel.hidePopover(); return; }
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      panel.style.top = `${Math.min(rect.bottom + 4, Math.max(8, window.innerHeight - panel.offsetHeight - 8))}px`;
      panel.style.left = `${Math.max(8, Math.min(rect.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - 8))}px`;
    };
    panel.showPopover();
    position();
    (panel.querySelector<HTMLElement>("button:not(:disabled), a[href]") ?? panel).focus({ preventScroll: true });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => { window.removeEventListener("resize", position); window.removeEventListener("scroll", position, true); if (panel.matches(":popover-open")) panel.hidePopover(); };
  }, [open, triggerRef]);
  return <div ref={ref} popover="manual" tabIndex={-1} className={`reader-popover ${className}`} onKeyDown={event => { if (event.key === "Escape" && onClose()) { event.preventDefault(); event.stopPropagation(); } }}>{children}</div>;
}
export function ReaderZoom({ zoom, onChange, menu }: { zoom: number; onChange: (value: number) => void; menu?: ReaderMenu }) {
  const local = useReaderMenu();
  const state = menu ?? local;
  const { t } = useI18n();
  return <div className="reader-zoom">
    <button ref={state.zoomTriggerRef} type="button" className="reader-zoom-trigger" aria-label={t(messages, "zoom")} data-tooltip={t(messages, "zoom")} aria-expanded={state.active === "zoom"} onClick={() => state.set(state.active === "zoom" ? null : "zoom")}>{zoom}%</button>
    <ReaderPopover open={state.active === "zoom"} triggerRef={state.zoomTriggerRef} onClose={state.close} className="reader-zoom-panel">
      {READER_ZOOM_LEVELS.map(value => <button type="button" key={value} aria-pressed={zoom === value} onClick={() => { onChange(value); state.close(); }}>{value}%</button>)}
      <button type="button" onClick={() => { onChange(100); state.close(); }}>{t(messages, "reset")}</button>
    </ReaderPopover>
  </div>;
}
export function ReaderIcon({ label, children, ...props }: { label: string; children: ReactNode } & Omit<React.ComponentPropsWithRef<"button">, "children">) {
  return <button type="button" {...props} className={`reader-icon ${props.className ?? ""}`} aria-label={label} data-tooltip={label}>{children}</button>;
}
export function ReaderLink({ label, children, ...props }: { label: string; children: ReactNode; href: string } & Omit<React.ComponentPropsWithRef<"a">, "children" | "target" | "rel">) {
  return <a {...props} target="_blank" rel="noopener noreferrer" className={`reader-icon ${props.className ?? ""}`} aria-label={label} data-tooltip={label}>{children}</a>;
}
