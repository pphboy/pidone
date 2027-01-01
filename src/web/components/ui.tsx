import React from "react";
import { Slot } from "@radix-ui/react-slot";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { ChevronRight, CircleAlert, LoaderCircle, X } from "lucide-react";
import { useI18n } from "../i18n";
import { workspaceMessages as m } from "../i18n/workspace.messages";
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
const styles = cva("btn", {
  variants: {
    variant: {
      ghost: "btn-ghost",
      primary: "btn-primary",
      outline: "btn-outline",
    },
    size: { icon: "btn-icon", small: "btn-small", default: "" },
  },
  defaultVariants: { variant: "ghost", size: "icon" },
});
export function Button({
  asChild,
  variant,
  size,
  className,
  ...props
}: React.ComponentPropsWithRef<"button"> &
  VariantProps<typeof styles> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      className={cn(styles({ variant, size }), className)}
      {...props}
    />
  );
}

export function Select({ className, children, ...props }: React.ComponentPropsWithRef<"select">) {
  const customizable = typeof CSS !== "undefined" &&
    CSS.supports("appearance: base-select") && CSS.supports("selector(::picker(select))");
  return (
    <select className={cn("select-control", className)} {...props}>
      {customizable && <button type="button">{React.createElement("selectedcontent")}</button>}
      {children}
    </select>
  );
}

export const isComposingKey = (event: Pick<KeyboardEvent, "isComposing" | "keyCode">) => event.isComposing || event.keyCode === 229;

export function restoreDialogFocus(target: HTMLElement | null | undefined) {
  if (!target?.isConnected || !target.getClientRects().length || target.matches(":disabled") || target.closest("[inert]")) return false;
  const active = document.activeElement;
  if (!active || active === document.body || !active.isConnected) target.focus({ preventScroll: true });
  return true;
}

// A customized native picker must receive Escape before Radix dismisses its dialog.
export function useNativeSelectEscape() {
  React.useEffect(() => {
    if (!CSS.supports("appearance: base-select") || !CSS.supports("selector(select:open)")) return;
    const preserve = (event: KeyboardEvent) => {
      if (event.key === "Escape" && event.target instanceof Element && event.target.closest(".select-control:open")) {
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", preserve, true);
    return () => window.removeEventListener("keydown", preserve, true);
  }, []);
}

export function DisclosureIcon({ size = 14 }: { size?: number }) {
  return <ChevronRight className="disclosure-icon" size={size} aria-hidden="true" />;
}

export function DialogHeader({ title, titleAdornment, className, children }: {
  title: React.ReactNode;
  titleAdornment?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <header className={cn("dialog-header", className)}>
      <div className="dialog-heading">{title}{titleAdornment}</div>
      {children}
    </header>
  );
}

export function DialogCloseButton({ label, hint = label, className, ...props }: Omit<React.ComponentPropsWithRef<"button">, "title"> & { label: string; hint?: string }) {
  return (
    <button {...props} type="button" className={cn("dialog-close", className)} aria-label={label} data-action-hint={hint}>
      <X size={15} aria-hidden="true" />
    </button>
  );
}

type ConfirmDialogProps = {
  kind: "trash" | "task" | "session" | "preset" | "model" | "memory" | "memory-discard";
  title: string;
  children: React.ReactNode;
  cancel: string;
  action: string;
  cancelLabel?: string;
  actionLabel?: string;
  busy?: boolean;
  pendingText?: string;
  disabled?: boolean;
  blocked?: boolean;
  error?: React.ReactNode;
  onCancel(): void;
  onConfirm(button: HTMLButtonElement): void;
};

// The native top layer also works inside a modal team picker. Keep the dialog
// outside the list so no row changes size or loses its actions while deciding.
export function ConfirmDialog({ kind, title, children, cancel, action, cancelLabel, actionLabel,
  busy, pendingText, disabled, blocked, error, onCancel, onConfirm }: ConfirmDialogProps) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const cancelButton = React.useRef<HTMLButtonElement>(null);
  const titleId = React.useId(), descriptionId = React.useId();
  const dismiss = React.useEffectEvent(() => { if (!busy) onCancel(); });
  React.useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    cancelButton.current?.focus({ preventScroll: true });
    // Parent Radix layers handle Escape during document capture.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !node.open || !node.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!isComposingKey(event)) dismiss();
    };
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("keydown", escape, true);
      node.close();
    };
  }, []);
  React.useLayoutEffect(() => {
    if (error && !busy) cancelButton.current?.focus({ preventScroll: true });
  }, [!!error, busy]);
  return (
    <dialog ref={dialog} className="decision-dialog" data-confirm={kind} role="alertdialog"
      aria-labelledby={titleId} aria-describedby={descriptionId} aria-modal="true" aria-busy={!!busy}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!busy) onCancel(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key !== "Tab") return;
        // Keep reverse tabbing inside the decision, including an optional retry.
        const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
      onClick={event => {
        event.stopPropagation();
        if (event.target !== event.currentTarget || busy) return;
        const r = event.currentTarget.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onCancel();
      }}>
      <div className="decision-body">
        <CircleAlert className="decision-icon" size={21} aria-hidden="true" />
        <div className="decision-copy">
          <h2 id={titleId}>{title}</h2>
          <div id={descriptionId}>{children}</div>
          {error && <div role="alert" className="decision-error">{error}</div>}
        </div>
      </div>
      <footer className="decision-actions">
        <Button ref={cancelButton} type="button" size="small" variant="outline" data-cancel=""
          aria-label={cancelLabel} aria-disabled={!!busy} onClick={() => { if (!busy) onCancel(); }}>{cancel}</Button>
        <Button type="button" size="small" variant="primary" data-accept="" data-danger={!blocked || undefined}
          aria-label={actionLabel} aria-disabled={!!busy || !!disabled} aria-busy={!!busy}
          onClick={event => { if (!busy && !disabled) onConfirm(event.currentTarget); }}>
          {busy && <LoaderCircle className="task-request-spinner" size={14} aria-hidden="true" />}
          {action}
        </Button>
      </footer>
      {pendingText && <span className="sr-only" role="status">{busy ? pendingText : ""}</span>}
    </dialog>
  );
}

export function Sheet({
  open,
  onOpenChange,
  title,
  heading,
  renderTitle,
  titleAdornment,
  headerActions,
  headerActionsBeforeClose = false,
  headerClassName,
  children,
  wide = false,
  className,
  onCloseAutoFocus,
  onOpenAutoFocus,
  onEscapeKeyDown,
}: {
  open: boolean;
  onOpenChange(value: boolean): void;
  title: string;
  heading?: string;
  renderTitle?: (title: string) => React.ReactNode;
  titleAdornment?: React.ReactNode;
  headerActions?: React.ReactNode;
  headerActionsBeforeClose?: boolean;
  headerClassName?: string;
  children: React.ReactNode;
  wide?: boolean;
  className?: string;
  onCloseAutoFocus?: DialogPrimitive.DialogContentProps["onCloseAutoFocus"];
  onOpenAutoFocus?: DialogPrimitive.DialogContentProps["onOpenAutoFocus"];
  onEscapeKeyDown?: DialogPrimitive.DialogContentProps["onEscapeKeyDown"];
}) {
  const { t } = useI18n();
  const opener = React.useRef<HTMLElement | null>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="sheet-overlay" />
        <DialogPrimitive.Content
          onEscapeKeyDown={(event) => {
            if (isComposingKey(event)) event.preventDefault();
            else onEscapeKeyDown?.(event);
          }}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event);
            const target = opener.current;
            opener.current = null;
            if (event.defaultPrevented) return;
            if (document.activeElement !== document.body || restoreDialogFocus(target)) event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            onOpenAutoFocus?.(event);
            if (event.defaultPrevented) return;
            const active = document.activeElement;
            opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
          }}
          className={cn("sheet", wide && "sheet-wide", className)}
        >
          {heading !== undefined && <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>}
          <DialogPrimitive.Description className="sr-only">
            {t(m, "sheetDescription", { title })}
          </DialogPrimitive.Description>
          <DialogHeader className={headerClassName} titleAdornment={titleAdornment} title={heading === undefined
            ? <DialogPrimitive.Title data-action-hint={renderTitle ? undefined : title}>{renderTitle ? renderTitle(title) : title}</DialogPrimitive.Title>
            : <h2 data-action-hint={heading}>{heading}</h2>}>
            {headerActionsBeforeClose && headerActions}
            <DialogPrimitive.Close asChild>
              <DialogCloseButton className="sheet-close" label={t(m, "closeDetails")} hint={t(m, "close")} />
            </DialogPrimitive.Close>
            {!headerActionsBeforeClose && headerActions}
          </DialogHeader>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
const palettes = ["#648cc8", "#9b79c6", "#5a9e87", "#c78c58", "#bc7e91"];
export function Avatar({
  seed,
  small = false,
}: {
  seed: string;
  small?: boolean;
}) {
  const { t } = useI18n();
  const color =
    palettes[
      [...seed].reduce((n, c) => n + c.charCodeAt(0), 0) % palettes.length
    ];
  return (
    <span
      className={cn("pixel-avatar", small && "pixel-small")}
      style={{ color }}
      aria-label={t(m, "avatar")}
    >
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
        <path
          fill="currentColor"
          d="M7 1h2v3H7zM4 4h8v1h2v2h1v6h-2v2H3v-2H1V7h1V5h2z"
        />
        <path fill="#fff" d="M4 7h8v5H4z" />
        <path fill="currentColor" d="M5 8h2v2H5zm4 0h2v2H9zM6 12h4v1H6z" />
      </svg>
    </span>
  );
}
