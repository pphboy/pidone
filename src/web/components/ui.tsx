import React from "react";
import { Slot } from "@radix-ui/react-slot";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { ChevronRight, X } from "lucide-react";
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

export function DialogHeader({ title, className, children }: {
  title: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <header className={cn("dialog-header", className)}>
      <div className="dialog-heading">{title}</div>
      {children}
    </header>
  );
}

export function DialogCloseButton({ label, className, title, ...props }: React.ComponentPropsWithRef<"button"> & { label: string }) {
  return (
    <button {...props} type="button" className={cn("dialog-close", className)} aria-label={label} title={title === "" ? undefined : title ?? label}>
      <X size={15} aria-hidden="true" />
    </button>
  );
}

export function Sheet({
  open,
  onOpenChange,
  title,
  heading,
  headerActions,
  headerActionsBeforeClose = false,
  closeTooltip = false,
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
  headerActions?: React.ReactNode;
  headerActionsBeforeClose?: boolean;
  closeTooltip?: boolean;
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
          onEscapeKeyDown={onEscapeKeyDown}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event);
            if (event.defaultPrevented) return;
            const target = opener.current;
            opener.current = null;
            if (target?.isConnected && target.getClientRects().length) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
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
          <DialogHeader className={headerClassName} title={heading === undefined
            ? <DialogPrimitive.Title title={title}>{title}</DialogPrimitive.Title>
            : <h2 title={heading}>{heading}</h2>}>
            {headerActionsBeforeClose && headerActions}
            <DialogPrimitive.Close asChild>
              <DialogCloseButton className="sheet-close" label={t(m, "closeDetails")} title={closeTooltip ? "" : t(m, "close")} data-tooltip={closeTooltip ? t(m, "close") : undefined} />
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
