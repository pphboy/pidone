import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { useI18n } from "../i18n";
import { chatMessages as m } from "../i18n/chat.messages";
import type { ChatReference } from "../../shared/contracts";

type Candidate = { path: string; name: string; workspace: string } | { id: string; name: string; description: string };
type Trigger = { kind: "/" | "@" | "$"; query: string; start: number; end: number };
const commands = ["new", "resume", "model", "thinking"];
// Chromium keeps a temporary trailing newline as a caret position after a line break.
const trailingCaret = new WeakMap<HTMLElement, Node>();

function read(root: HTMLElement) {
  let content = "";
  const references: ChatReference[] = [];
  const visit = (node: Node) => {
    if (node === trailingCaret.get(root) && node === root.lastChild && node.textContent === "\n") return;
    if (node.nodeType === Node.TEXT_NODE) { content += node.textContent ?? ""; return; }
    if (!(node instanceof HTMLElement)) return;
    if (node.dataset.reference) {
      const ref = JSON.parse(node.dataset.reference) as ChatReference;
      const start = content.length;
      content += node.textContent ?? "";
      references.push({ ...ref, start, end: content.length });
      return;
    }
    if (node.tagName === "BR") { content += "\n"; return; }
    const block = node !== root && (node.tagName === "DIV" || node.tagName === "P");
    if (block && content && !content.endsWith("\n")) content += "\n";
    node.childNodes.forEach(visit);
  };
  visit(root);
  return { content, references };
}
function render(root: HTMLElement, content: string, references: ChatReference[]) {
  root.replaceChildren();
  let offset = 0;
  for (const ref of references) {
    if (ref.start < offset || ref.end > content.length) continue;
    root.append(document.createTextNode(content.slice(offset, ref.start)));
    const tag = document.createElement("span");
    tag.contentEditable = "false";
    tag.className = "chat-reference";
    tag.dataset.reference = JSON.stringify(ref);
    tag.textContent = content.slice(ref.start, ref.end);
    tag.title = tag.textContent;
    root.append(tag);
    offset = ref.end;
  }
  root.append(document.createTextNode(content.slice(offset)));
  if (content.endsWith("\n")) {
    const caret = document.createTextNode("\n");
    root.append(caret);
    trailingCaret.set(root, caret);
  }
}
function caretOffset(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed || !root.contains(selection.anchorNode)) return null;
  const range = selection.getRangeAt(0).cloneRange();
  range.selectNodeContents(root);
  range.setEnd(selection.anchorNode!, selection.anchorOffset);
  return range.toString().length;
}
function rangeAt(root: HTMLElement, start: number, end: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let pos = 0, started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = pos + (node.textContent?.length ?? 0);
    if (!started && start <= next) { range.setStart(node, start - pos); started = true; }
    if (started && end <= next) { range.setEnd(node, end - pos); return range; }
    pos = next;
  }
  return null;
}
export function ChatEditor({ sessionId, target, content, references, editorRef, disabled, onChange, onSubmit, onCommand, onFiles }: {
  sessionId: string; target: "main" | "task"; content: string; references: ChatReference[];
  editorRef: React.RefObject<HTMLDivElement | null>; disabled: boolean;
  onChange(content: string, refs: ChatReference[]): void; onSubmit(): void;
  onCommand(command: string): void; onFiles(files: File[]): void;
}) {
  const { t } = useI18n();
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [result, setResult] = useState<{ key: string; items: Candidate[]; error?: string }>({ key: "", items: [] });
  const [highlight, setHighlight] = useState(0);
  const [dismissed, setDismissed] = useState("");
  const [loading, setLoading] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; width: number; maxHeight: number }>();
  const composing = useRef(false);
  const key = trigger ? `${sessionId}:${trigger.kind}:${trigger.start}:${trigger.query}` : "";
  useLayoutEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    const current = read(root);
    if (current.content !== content || JSON.stringify(current.references) !== JSON.stringify(references)) render(root, content, references);
  }, [sessionId, content, references, editorRef]);
  useEffect(() => { setTrigger(null); setDismissed(""); }, [sessionId]);
  useEffect(() => {
    if (!trigger || trigger.kind === "/" || key === dismissed) return;
    let active = true;
    setLoading(true);
    void api<Candidate[]>(`/api/sessions/${sessionId}/candidates?kind=${trigger.kind === "@" ? "file" : "skill"}&q=${encodeURIComponent(trigger.query)}`)
      .then((items) => { if (active) setResult({ key, items }); }, () => { if (active) setResult({ key, items: [], error: "searchUnavailable" }); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [key, dismissed]);
  const update = () => {
    const root = editorRef.current;
    if (!root) return;
    const result = read(root);
    onChange(result.content, result.references);
    const caret = caretOffset(root);
    if (caret === null) { setTrigger(null); return; }
    const before = result.content.slice(0, caret);
    const match = before.match(/(?:^|\s)([@$])([^\s@$]*)$/) ?? before.match(/^(\/)([^\s/]*)$/);
    if (!match) { setTrigger(null); return; }
    const query = match[2]!, kind = match[1] as Trigger["kind"];
    const start = caret - query.length - 1;
    if (result.references.some((ref) => start < ref.end && caret > ref.start)) { setTrigger(null); return; }
    setHighlight(0); setTrigger({ kind, query, start, end: caret });
  };
  const insertText = (text: string) => {
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    lines.forEach((line, index) => {
      if (index) insertLineBreak();
      if (line) document.execCommand("insertText", false, line);
    });
  };
  const insertLineBreak = () => {
    document.execCommand("insertLineBreak");
    const root = editorRef.current, selection = window.getSelection();
    const node = selection?.anchorNode;
    if (root && node && selection?.anchorOffset === 0 && node === root.lastChild &&
      node.nodeType === Node.TEXT_NODE && node.textContent === "\n" && node.previousSibling?.textContent?.endsWith("\n"))
      trailingCaret.set(root, node);
    update();
  };
  const list: (Candidate | { name: string })[] = !trigger || key === dismissed ? [] : trigger.kind === "/"
    ? commands.filter((name) => (target === "main" || name === "resume" || name === "model") && name.startsWith(trigger.query)).map((name) => ({ name }))
    : result.key === key ? result.items : [];
  const menuOpen = !!trigger && key !== dismissed;
  useLayoutEffect(() => {
    const popup = menu.current;
    const anchor = editorRef.current?.closest(".composer");
    if (!menuOpen || !popup || !anchor) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(rect.width, 420, window.innerWidth - 16);
      const above = Math.max(0, rect.top - 14);
      const below = Math.max(0, window.innerHeight - rect.bottom - 14);
      const wanted = Math.min(popup.scrollHeight, 240, window.innerHeight * 0.4);
      const useAbove = above >= wanted || above >= below;
      const maxHeight = Math.min(wanted, useAbove ? above : below);
      const top = useAbove ? rect.top - 6 - maxHeight : rect.bottom + 6;
      setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top, width, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [menuOpen, key, result, editorRef]);
  useLayoutEffect(() => {
    const popup = menu.current;
    const selected = popup?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    if (!popup || !selected) return;
    const top = selected.offsetTop, bottom = top + selected.offsetHeight;
    if (top < popup.scrollTop) popup.scrollTop = top;
    else if (bottom > popup.scrollTop + popup.clientHeight) popup.scrollTop = bottom - popup.clientHeight;
  }, [highlight, menuOpen, result]);
  const choose = (item: Candidate | { name: string }, completeOnly = false) => {
    const root = editorRef.current;
    if (!root || !trigger) return;
    if (trigger.kind === "/" && !completeOnly) { setTrigger(null); onCommand(item.name); return; }
    const range = rangeAt(root, trigger.start, trigger.end);
    if (!range) return;
    range.deleteContents();
    let node: Node;
    if (trigger.kind === "/") node = document.createTextNode(`/${item.name}`);
    else {
      const tag = document.createElement("span");
      const value = item as Candidate;
      const label = trigger.kind === "@" && "path" in value ? `@${value.path}` : `$${value.name}`;
      const ref = "path" in value ? { kind: "file", path: value.path, workspace: value.workspace } : "id" in value ? { kind: "skill", id: value.id, name: value.name } : null;
      if (!ref) return;
      tag.contentEditable = "false"; tag.className = "chat-reference"; tag.textContent = label; tag.title = label;
      tag.dataset.reference = JSON.stringify({ ...ref, start: trigger.start, end: trigger.start + label.length });
      node = tag;
    }
    range.insertNode(node); range.setStartAfter(node); range.collapse(true);
    const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
    root.focus(); setTrigger(null); update();
    if (trigger.kind === "/") setDismissed(`${sessionId}:/:0:${item.name}`);
  };
  return <>
    <div ref={editorRef} id="chat-draft" className="chat-editor" role="textbox" aria-multiline="true" aria-label={t(m, "input")}
      aria-describedby="composer-shortcuts" aria-autocomplete="list" aria-controls={trigger && key !== dismissed ? "chat-candidates" : undefined}
      aria-activedescendant={trigger && key !== dismissed && list[highlight] ? `chat-candidate-${highlight}` : undefined}
      contentEditable aria-disabled={disabled} suppressContentEditableWarning data-placeholder={target === "task" ? t(m, "taskPlaceholder") : t(m, "mainPlaceholder")}
      onBeforeInput={(event) => { if (disabled) event.preventDefault(); }}
      onInput={update} onClick={update} onKeyUp={(event) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) update(); }}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; update(); }}
      onPaste={(event) => {
        event.preventDefault();
        const files = Array.from(event.clipboardData.items).filter((item) => item.kind === "file").map((item) => item.getAsFile()).filter((file): file is File => !!file);
        if (files.length) onFiles(files); else insertText(event.clipboardData.getData("text/plain"));
      }}
      onKeyDown={(event) => {
        if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (trigger && key !== dismissed) {
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDismissed(key); return; }
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && list.length) { event.preventDefault(); setHighlight((highlight + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length); return; }
          if ((event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey || event.key === "Tab") && list[highlight]) { event.preventDefault(); choose(list[highlight]!, event.key === "Tab" && trigger.kind === "/"); return; }
        }
        if (event.key === "Enter" && event.shiftKey) {
          event.preventDefault();
          insertLineBreak();
          return;
        }
        if (event.key === "Enter" && !event.altKey) { event.preventDefault(); onSubmit(); }
      }} />
    {trigger && menuOpen && createPortal(<div ref={menu} id="chat-candidates" className={`chat-candidates${trigger.kind === "$" ? " chat-candidates-skills" : ""}`} role="listbox" aria-label={t(m, "candidates")} style={position}>
      {trigger.kind !== "$" && <div className="chat-candidates-title">{trigger.kind === "/" ? t(m, "commands") : t(m, "files")}</div>}
      {list.length ? list.map((item, index) => <button type="button" id={`chat-candidate-${index}`} role="option" aria-selected={index === highlight} key={"path" in item ? String(item.path) : "id" in item ? String(item.id) : item.name}
        onPointerDown={(event) => event.preventDefault()} onClick={() => choose(item)}>
        <strong>{trigger.kind === "/" ? `/${item.name}` : item.name}</strong><small>{"path" in item ? String(item.path) : "description" in item ? String(item.description) : ""}</small>
      </button>) : <div className="chat-candidates-empty">{loading ? t(m, "searching") : result.key === key && result.error ? t(m, "searchUnavailable") : t(m, "noCandidates")}</div>}
    </div>, document.body)}
  </>;
}
