import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronUp, Inbox, ListFilter, LoaderCircle, RotateCw, Search, TriangleAlert } from "lucide-react";
import type { ModelListRequest, ModelListResponse } from "../../shared/model-settings";
import { ApiError, serviceApi } from "../api";
import { useI18n } from "../i18n";
import { errorMessages } from "../i18n/errors.messages";
import { modelUiMessages as m } from "../i18n/model-ui.messages";
import { Button } from "./ui";

type ListFailure = "MODEL_NOT_FOUND" | "MODEL_LIST_AUTH" | "MODEL_LIST_UNAVAILABLE" | "MODEL_LIST_NETWORK" | "MODEL_LIST_TIMEOUT" | "MODEL_LIST_CANCELLED";
const keyFailures = ["API_KEY_REQUIRED", "MODEL_LIST_KEY_REQUIRED_FOR_ADDRESS", "API_KEY_INVALID_SYNTAX", "API_KEY_ENV_UNAVAILABLE"] as const;
export type ModelListKeyFailure = typeof keyFailures[number];
const isKeyFailure = (code: unknown): code is ModelListKeyFailure => keyFailures.some(value => value === code);
type Result = { state: "loading" } | { state: "ready"; ids: string[] } | { state: "error"; code: ListFailure };

function listFailure(error: unknown): ListFailure {
  // Do not display unclassified messages from this request, including JSON parse errors.
  if (!(error instanceof ApiError)) return error instanceof TypeError ? "MODEL_LIST_NETWORK" : "MODEL_LIST_UNAVAILABLE";
  switch (error.code) {
    case "MODEL_NOT_FOUND":
    case "MODEL_LIST_AUTH":
    case "MODEL_LIST_NETWORK":
    case "MODEL_LIST_TIMEOUT":
    case "MODEL_LIST_CANCELLED": return error.code;
    default: return "MODEL_LIST_UNAVAILABLE";
  }
}

export function useProviderModelList(visible: boolean) {
  const [result, setResult] = useState<Result | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const abort = useCallback(() => {
    const current = inFlight.current;
    inFlight.current = null;
    current?.abort();
  }, []);
  const dismiss = useCallback(() => { abort(); setResult(null); }, [abort]);
  useLayoutEffect(() => {
    if (!visible) dismiss();
    return abort;
  }, [visible, dismiss, abort]);

  const fetchList = async (input: ModelListRequest, onKeyFailure: (code: ModelListKeyFailure) => void) => {
    if (!visible) return;
    abort();
    const current = new AbortController();
    inFlight.current = current;
    setResult({ state: "loading" });
    try {
      const response = await serviceApi<ModelListResponse>("/api/models/list", input, { signal: current.signal });
      if (inFlight.current === current) setResult({ state: "ready", ids: response.modelIds });
    } catch (error) {
      if (inFlight.current !== current) return;
      if (error instanceof ApiError && isKeyFailure(error.code)) {
        setResult(null);
        onKeyFailure(error.code);
      } else setResult({ state: "error", code: listFailure(error) });
    } finally {
      if (inFlight.current === current) inFlight.current = null;
    }
  };
  return { result: visible ? result : null, fetchList, dismiss };
}

const expandedModelList = (dialog: HTMLElement | null) =>
  dialog?.querySelector<HTMLButtonElement>('[data-model-list-toggle][aria-expanded="true"]');

// Radix listens for Escape in document capture, before a field's onKeyDown.
export function dismissModelListOnEscape(event: KeyboardEvent, dialog: HTMLElement | null) {
  const control = expandedModelList(dialog);
  if (!control) return false;
  event.preventDefault();
  if (!event.isComposing && event.keyCode !== 229) control.click();
  return true;
}

export function keepModelListBackdropFocus(event: React.MouseEvent, dialog: HTMLElement | null) {
  // Keep the current focus until Radix processes the completed backdrop click.
  if (event.button === 0 && !event.ctrlKey && expandedModelList(dialog)) event.preventDefault();
}

export function dismissModelListOnBackdrop(event: CustomEvent<{ originalEvent: PointerEvent }>, dialog: HTMLElement | null) {
  const { target, button, ctrlKey } = event.detail.originalEvent;
  if (button !== 0 || ctrlKey || !(target instanceof Element) || !target.closest(".model-settings-overlay")) return;
  const control = expandedModelList(dialog);
  if (!control) return;
  event.preventDefault();
  control.click();
}

export function ModelIdField({ value, onChange, result, onFetch, onDismiss }: {
  value: string; onChange(value: string): void; result: Result | null;
  onFetch(): boolean; onDismiss(): void;
}) {
  const { t } = useI18n();
  const id = useId(), inputId = `${id}-input`, listId = `${id}-options`;
  const anchor = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const floating = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const [active, setActive] = useState(-1);
  const open = result !== null;
  const filter = value.trim().toLowerCase();
  const matches = result?.state === "ready" ? result.ids.filter(option => option.toLowerCase().includes(filter)) : [];
  const optionId = (index: number) => `${listId}-${index}`;
  const focusInput = () => input.current?.focus({ preventScroll: true });
  const fetch = () => { setActive(-1); if (onFetch()) focusInput(); };
  const dismissAndFocus = () => { onDismiss(); focusInput(); };
  const choose = (option: string) => { if (option !== value) onChange(option); dismissAndFocus(); };

  useLayoutEffect(() => {
    if (!open || !anchor.current || !floating.current) return;
    const field = anchor.current, popup = floating.current;
    const dialog = field.closest('[role="dialog"]');
    const scrollPanel = field.closest<HTMLElement>(".settings-panel, .first-run-panel");
    if (!scrollPanel) return;
    const place = () => {
      const bounds = scrollPanel.getBoundingClientRect(), fieldRect = field.getBoundingClientRect();
      const viewTop = window.visualViewport?.offsetTop ?? 0;
      const viewBottom = window.visualViewport ? viewTop + window.visualViewport.height : window.innerHeight;
      const top = Math.max(bounds.top, viewTop), bottom = Math.min(bounds.bottom, viewBottom);
      const above = fieldRect.top - top - 10, below = bottom - fieldRect.bottom - 10;
      // Measure the contents, not the currently clipped popup. Short feedback can stay below
      // even when a full list must flip above to keep more of its rows in the scrollport.
      const contentHeight = Array.from(popup.children).reduce((sum, child) => sum + child.scrollHeight, 2);
      const flip = Math.min(contentHeight, 248) > below && above > below;
      popup.dataset.side = flip ? "above" : "below";
      popup.style.maxHeight = `${Math.max(0, Math.min(248, flip ? above : below))}px`;
      if (fieldRect.bottom <= top || fieldRect.top >= bottom) onDismiss();
    };
    const outside = (event: Event) => {
      if (event.target instanceof Node && !field.contains(event.target)) onDismiss();
    };
    const resize = new ResizeObserver(place);
    resize.observe(field);
    resize.observe(scrollPanel);
    place();
    scrollPanel.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    // Outside the dialog, the modal owns dismissal (including its backdrop).
    dialog?.addEventListener("pointerdown", outside, true);
    dialog?.addEventListener("focusin", outside);
    return () => {
      resize.disconnect();
      scrollPanel.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      dialog?.removeEventListener("pointerdown", outside, true);
      dialog?.removeEventListener("focusin", outside);
    };
  }, [open, result, filter, onDismiss]);

  const toggleLabel = t(m, open ? "listClose" : "listFetch");
  const retryLabel = t(m, "listRetry");
  const isLoading = result?.state === "loading", failed = result?.state === "error";
  const empty = result?.state === "ready" && result.ids.length === 0;
  const feedback = isLoading ? t(m, "listLoading")
    : failed ? t(errorMessages, result.code)
    : empty ? t(m, "listEmpty") : matches.length === 0 ? t(m, "listNoMatches") : null;
  const FeedbackIcon = isLoading ? LoaderCircle : failed ? TriangleAlert : empty ? Inbox : Search;
  return <div className="model-id-field">
    <label htmlFor={inputId}>{t(m, "modelId")}</label>
    <div className="model-id-anchor" ref={anchor} data-expanded={open}>
      <input id={inputId} ref={input} autoComplete="off" spellCheck={false} value={value}
        {...(open ? { role: "combobox", "aria-autocomplete": "list", "aria-expanded": true, "aria-controls": listId,
          "aria-activedescendant": matches[active] === undefined ? undefined : optionId(active) } : {})}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onBlur={() => { composing.current = false; }}
        onChange={event => { setActive(-1); if (list.current) list.current.scrollTop = 0; onChange(event.target.value); }}
        onKeyDown={event => {
          if (!open || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") {
            event.preventDefault();
            if (!composing.current && matches[active] !== undefined) choose(matches[active]!);
          } else if (!composing.current && (event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            const offset = event.key === "ArrowDown" ? 1 : -1;
            const next = active < 0 ? (offset === 1 ? 0 : matches.length - 1) : (active + offset + matches.length) % matches.length;
            setActive(next);
            const viewport = list.current, row = viewport?.children[next];
            if (row && viewport) {
              const top = viewport.getBoundingClientRect().top + viewport.clientTop;
              const bottom = top + viewport.clientHeight, rowRect = row.getBoundingClientRect();
              viewport.scrollTop += rowRect.top < top ? rowRect.top - top : Math.max(0, rowRect.bottom - bottom);
            }
          }
        }} placeholder={t(m, open ? "listFilter" : "modelIdHelp")} required />
      <Button type="button" className="model-icon-action model-list-toggle" data-model-list-toggle aria-label={toggleLabel} data-tooltip={toggleLabel}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={open ? dismissAndFocus : fetch}>
        {open ? <ChevronUp size={17} aria-hidden="true" /> : <ListFilter size={17} aria-hidden="true" />}
      </Button>
      {open && <div className="model-list-popover" ref={floating}>
        {feedback && <div className="model-list-feedback" data-error={failed} data-loading={isLoading}>
          <FeedbackIcon size={16} aria-hidden="true" />
          <p role="status">{feedback}{(failed || empty) && <> {t(m, "listManual")}</>}</p>
          {(failed || empty) && <Button type="button" className="model-icon-action model-list-retry" aria-label={retryLabel} data-tooltip={retryLabel} onClick={fetch}><RotateCw size={16} aria-hidden="true" /></Button>}
        </div>}
        <div className="model-list-options" id={listId} ref={list} role="listbox" aria-label={t(m, "listOptions")} aria-busy={isLoading}>
          {matches.map((option, index) => {
            const lower = option.toLowerCase();
            const start = filter && lower.length === option.length ? lower.indexOf(filter) : -1;
            return <div id={optionId(index)} key={option} role="option" aria-selected={option === value} data-active={active === index}
              onPointerMove={event => { if (event.pointerType === "mouse") setActive(index); }}
              onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
              <span>{start < 0 ? option : <>{option.slice(0, start)}<mark>{option.slice(start, start + filter.length)}</mark>{option.slice(start + filter.length)}</>}</span>
              {option === value && <Check size={15} aria-hidden="true" />}
            </div>;
          })}
        </div>
      </div>}
    </div>
  </div>;
}
