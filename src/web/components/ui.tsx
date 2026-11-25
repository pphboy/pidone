import React from "react";
import { Slot } from "@radix-ui/react-slot";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { X } from "lucide-react";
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
}: React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof styles> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      className={cn(styles({ variant, size }), className)}
      {...props}
    />
  );
}
export function Sheet({
  open,
  onOpenChange,
  title,
  children,
  wide = false,
  className,
  onCloseAutoFocus,
  onOpenAutoFocus,
}: {
  open: boolean;
  onOpenChange(value: boolean): void;
  title: string;
  children: React.ReactNode;
  wide?: boolean;
  className?: string;
  onCloseAutoFocus?: DialogPrimitive.DialogContentProps["onCloseAutoFocus"];
  onOpenAutoFocus?: DialogPrimitive.DialogContentProps["onOpenAutoFocus"];
}) {
  const { t } = useI18n();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="sheet-overlay" />
        <DialogPrimitive.Content
          onCloseAutoFocus={onCloseAutoFocus}
          onOpenAutoFocus={onOpenAutoFocus}
          className={cn("sheet", wide && "sheet-wide", className)}
        >
          <DialogPrimitive.Title className="sr-only">
            {title}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            {t(m, "sheetDescription", { title })}
          </DialogPrimitive.Description>
          <DialogPrimitive.Close asChild>
            <Button className="sheet-close" aria-label={t(m, "closeDetails")} title={t(m, "close")}>
              <X size={18} />
            </Button>
          </DialogPrimitive.Close>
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
