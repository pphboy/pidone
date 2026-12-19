import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

function rowControl(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>("[data-session-row]") : null;
}

type Modality = "mouse" | "keyboard" | "touch" | "pen";
type Owner = { id: string; input: Modality };

export function useSessionRowInteraction(list: React.RefObject<HTMLDivElement | null>, enabled: boolean, locked: boolean) {
  const [owner, setOwner] = useState<Owner | null>(null);
  const current = useRef<Owner | null>(null);
  const input = useRef<Modality | null>(null);
  const [tip, setTip] = useState<{ text: string; top: number; left: number | null; right: number | null; above: boolean } | null>(null);
  const touchTip = useRef<{ id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const suppressClick = useRef<HTMLElement | null>(null);
  const cancelHoverTip = useRef<(() => void) | null>(null);
  const set = (id?: string, source: Modality = "keyboard") => {
    if (current.current?.id === id && current.current?.input === source || !id && !current.current) return;
    const next = id ? { id, input: source } : null;
    current.current = next;
    setOwner(next);
  };
  const cancelTip = () => {
    clearTimeout(touchTip.current?.timer);
    touchTip.current = null;
    setTip(null);
  };
  const showTip = (target: HTMLElement) => {
    const detail = target.dataset.sessionDetails;
    const text = detail ?? target.dataset.tip;
    if (!text) return;
    const box = target.getBoundingClientRect();
    const above = box.bottom > window.innerHeight - 110;
    const right = detail ? null : Math.max(6, window.innerWidth - box.right);
    const left = right === null ? Math.max(6, Math.min(box.left, window.innerWidth - 326)) : null;
    setTip({ text, above, top: above ? box.top - 4 : box.bottom + 4, left, right });
  };
  const scroll = () => {
    cancelHoverTip.current?.();
    if (current.current?.input !== "keyboard") set();
    cancelTip();
  };
  useEffect(() => {
    const node = list.current;
    if (!enabled || !node) return;
    const getId = (target: EventTarget | null) => {
      const row = rowControl(target);
      return row && node.contains(row) ? row.dataset.sessionRow : undefined;
    };
    const keyboardRow = () => {
      const active = document.activeElement;
      return active instanceof HTMLElement && active.matches(":focus-visible") ? getId(active) : undefined;
    };
    let hoveredAction: HTMLElement | null = null;
    let hoverTimer: ReturnType<typeof setTimeout> | undefined;
    const clearHover = () => {
      hoveredAction = null;
      clearTimeout(hoverTimer);
    };
    cancelHoverTip.current = clearHover;
    const hoverTip = (action: HTMLElement | null) => {
      if (hoveredAction === action) return;
      clearHover();
      cancelTip();
      if (!action) return;
      hoveredAction = action;
      hoverTimer = setTimeout(() => {
        if (action.isConnected && action.matches(":hover")) showTip(action);
      }, 280);
    };
    const down = (event: PointerEvent) => {
      input.current = event.pointerType as Modality;
      clearHover();
      cancelTip();
      suppressClick.current = null;
      const id = getId(event.target);
      if (current.current?.id !== id) set();
      else if (id && current.current && !locked) set(id, input.current);
      if ((input.current === "touch" || input.current === "pen") && getId(event.target) && event.target instanceof Element) {
        const target = event.target.closest<HTMLElement>(".session-row-open");
        if (target) touchTip.current = { id: event.pointerId, x: event.clientX, y: event.clientY, timer: setTimeout(() => {
          if (!target.isConnected) return;
          suppressClick.current = target;
          showTip(target);
        }, 400) };
      }
    };
    const move = (event: PointerEvent) => {
      const touch = touchTip.current;
      if (touch && touch.id === event.pointerId && Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > 8) cancelTip();
      if (event.pointerType !== "mouse" || event.buttons !== 0 || !(event.target instanceof Element)) return;
      hoverTip(event.target.closest<HTMLElement>(".session-row-action[data-tip]:not(:disabled)"));
      if (locked) return;
      input.current = "mouse";
      const id = getId(event.target);
      const focused = keyboardRow();
      // Keep a collapsed timestamp clickable when the pointer crosses rows.
      // Revealing under it could replace the click target with an action.
      if (!id || id === focused || event.target.closest(".session-row-time")) {
        set(focused);
        return;
      }
      // Focus on a soon-to-be hidden action would fall back to the document.
      // Keep a visible focus target without giving the old row a second owner.
      const active = document.activeElement;
      if (focused && active instanceof HTMLElement && active.closest(".session-row-actions")) {
        rowControl(active)?.querySelector<HTMLElement>(".session-row-open")?.focus({ preventScroll: true });
        cancelTip();
      }
      set(id, "mouse");
    };
    const leave = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      clearHover();
      const focused = keyboardRow();
      if (current.current?.input === "mouse") set(focused);
      if (touchTip.current || current.current?.input === "touch" || current.current?.input === "pen") return;
      cancelTip();
      if (focused && document.activeElement instanceof HTMLElement) showTip(document.activeElement);
    };
    const finish = (event: PointerEvent) => { if (touchTip.current?.id === event.pointerId) cancelTip(); };
    const focus = (event: FocusEvent) => {
      const id = getId(event.target);
      clearHover();
      cancelTip();
      if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) {
        input.current = "keyboard";
        if (!locked) set(id);
        if (id) showTip(event.target);
      } else if (!locked && current.current?.id !== id) set();
    };
    const key = (event: KeyboardEvent) => {
      input.current = "keyboard";
      if (locked || event.key !== "Tab" || event.defaultPrevented) return;
      const id = getId(event.target);
      if (event.shiftKey && event.target instanceof Element && event.target.matches(".session-row-open")) {
        const rows = Array.from(node.querySelectorAll<HTMLElement>("[data-session-row]"));
        const previous = rows[rows.indexOf(rowControl(event.target)!) - 1];
        if (previous) {
          event.preventDefault();
          flushSync(() => set(previous.dataset.sessionRow));
          previous.querySelector<HTMLButtonElement>(".session-row-actions button:last-child")?.focus();
          return;
        }
      }
      if (id) flushSync(() => set(id));
    };
    const blur = (event: FocusEvent) => {
      cancelTip();
      if (current.current?.input === "keyboard" && !getId(event.relatedTarget)) set();
    };
    const windowBlur = () => { clearHover(); cancelTip(); set(); };
    document.addEventListener("pointerdown", down, true);
    // pointermove (not mouseenter) follows actual mouse movement only. Layout
    // changes and touch compatibility events cannot reopen rows.
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerleave", leave);
    node.addEventListener("focusout", blur);
    document.addEventListener("pointerup", finish, true);
    document.addEventListener("pointercancel", finish, true);
    document.addEventListener("focusin", focus);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", windowBlur);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerleave", leave);
      node.removeEventListener("focusout", blur);
      document.removeEventListener("pointerup", finish, true);
      document.removeEventListener("pointercancel", finish, true);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", windowBlur);
      clearHover();
      cancelHoverTip.current = null;
      clearTimeout(touchTip.current?.timer);
      touchTip.current = null;
    };
  }, [enabled, locked, list]);
  return {
    owner: enabled && !locked ? owner : null,
    close: () => { cancelTip(); set(); },
    scroll,
    tip: enabled ? tip : null,
    skipOpen: (target: HTMLElement, detail: number) => {
      if (detail === 0 || suppressClick.current !== target) return false;
      suppressClick.current = null;
      return true;
    },
    reveal: (id: string) => { cancelTip(); set(id, input.current ?? "keyboard"); },
    returnTo: (id: string) => set(id, "keyboard"),
  };
}
