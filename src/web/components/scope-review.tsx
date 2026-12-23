import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, FilePenLine } from "lucide-react";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";
import { ScopeMarkdown } from "./chat-markdown";
import { Button } from "./ui";
import "./scope-review.css";

function ScopeIconButton({ label, children, ref, ...props }: ComponentProps<typeof Button> & {
  label: string;
  ref?: (button: HTMLButtonElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const setTrigger = useCallback((node: HTMLButtonElement | null) => {
    ref?.(node);
    trigger.current = node;
  }, [ref]);
  const hovered = useRef(false);
  const [show, setShow] = useState(false);
  const [position, setPosition] = useState<{ right: number; edge: number; above: boolean } | null>(null);
  const visible = show && props["aria-disabled"] !== true;
  useLayoutEffect(() => {
    if (!visible) return;
    const reposition = () => {
      const button = trigger.current;
      const rect = button?.getBoundingClientRect();
      const scrollport = button?.closest(".messages")?.getBoundingClientRect();
      if (!rect || !rect.width || (scrollport && (rect.top < scrollport.top || rect.bottom > scrollport.bottom))) {
        setPosition(null);
        return;
      }
      // Paint outside the scrolling chat and keep the localized label within
      // the viewport, including when its trigger is at the top of the chat.
      const above = rect.top >= 48;
      setPosition({ right: Math.max(8, window.innerWidth - rect.right), edge: above ? window.innerHeight - rect.top : rect.bottom, above });
    };
    reposition();
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [visible, label]);
  useEffect(() => {
    if (!visible) return;
    const dismiss = (event: KeyboardEvent) => { if (event.key === "Escape") setShow(false); };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [visible]);
  return <>
    <Button {...props} ref={setTrigger} type="button" size="icon" className="scope-action" aria-label={label}
      onPointerEnter={event => { if (event.pointerType !== "touch") { hovered.current = true; setShow(true); } }}
      onPointerLeave={event => { hovered.current = false; if (!event.currentTarget.matches(":focus-visible")) setShow(false); }}
      onFocus={event => { if (event.currentTarget.matches(":focus-visible")) setShow(true); }}
      onBlur={() => setShow(hovered.current)}>
      {children}
    </Button>
    {visible && position && createPortal(<span className="scope-action-tip" aria-hidden="true" style={{
      right: position.right,
      [position.above ? "bottom" : "top"]: position.edge + 4,
    }}>{label}</span>, document.body)}
  </>;
}

export function ScopeReview({ id, content, description, active, answered, busy, onApprove }: {
  id: string;
  content: string;
  description?: string;
  active: boolean;
  answered: boolean;
  busy: boolean;
  onApprove?: () => void;
}) {
  const { t } = useI18n();
  const bodyId = useId();
  const hintId = useId();
  const [expanded, setExpanded] = useState(false);
  const approveFocused = useRef(false);
  const approve = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const setApprove = useCallback((node: HTMLButtonElement | null) => {
    // Restore focus only if the action being removed still owned it.
    if (!node) approveFocused.current = document.activeElement === approve.current;
    approve.current = node;
  }, []);
  const setToggle = useCallback((node: HTMLButtonElement | null) => { toggle.current = node; }, []);
  const open = active || expanded;
  const status = active ? "pending" : answered ? "confirmed" : "updated";
  useLayoutEffect(() => {
    if (!active && approveFocused.current && document.activeElement === document.body) {
      toggle.current?.focus({ preventScroll: true });
    }
    if (!active) approveFocused.current = false;
  }, [active]);
  return <article className="question-card scope-review" data-question-id={id} data-scope-state={status} aria-label={t(m, "scopeReview")}>
    <header className="scope-header">
      <span className="scope-label">{t(m, "scopeReview")}</span>
      <span className="scope-status">{t(m, active ? "scopePending" : answered ? "scopeConfirmed" : "scopeUpdated")}</span>
      {!active && <ScopeIconButton ref={setToggle} label={t(m, open ? "scopeCollapse" : "scopeExpand")}
        aria-expanded={open} aria-controls={bodyId} onClick={() => setExpanded(!expanded)}>
        {open ? <ChevronUp size={17} aria-hidden="true" /> : <ChevronDown size={17} aria-hidden="true" />}
      </ScopeIconButton>}
    </header>
    <ScopeMarkdown bodyId={bodyId} open={open}>{content}</ScopeMarkdown>
    {active && <>
      {description && <p className="scope-description">{description}</p>}
      <footer className="scope-footer">
        <span id={hintId}>{t(m, "scopeHint")}</span>
        <ScopeIconButton ref={setApprove} label={t(m, "approveScope")} variant="primary" aria-describedby={hintId}
          aria-disabled={busy || !onApprove} onClick={onApprove}>
          <FilePenLine size={17} aria-hidden="true" />
        </ScopeIconButton>
      </footer>
    </>}
  </article>;
}
