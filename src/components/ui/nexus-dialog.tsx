"use client";

// NexusLink owned Dialog / AlertDialog (§54): one primitive serving
// both, same public surface the ui/* wrappers exposed over Radix.
// Modal by default: focus is trapped, Escape closes, focus returns
// to the trigger, body scroll locks, background is aria-hidden.
// An alert dialog additionally refuses outside dismissal and puts
// initial focus on its cancel action. RTL needs no special casing:
// layout is the wrappers' logical classes, keys are direction-free.

import * as React from "react";
import { createPortal } from "react-dom";

import {
  dialogDismisses,
  dialogInitialFocusIndex,
  dialogTrapIndex,
} from "./nexus-core";
import { Slot } from "./nexus-primitives";

export type DialogVariant = "dialog" | "alert-dialog";

interface DialogContextValue {
  variant: DialogVariant;
  open: boolean;
  modal: boolean;
  setOpen: (open: boolean) => void;
  contentId: string;
  titleId: string;
  descriptionId: string;
  hasTitle: boolean;
  hasDescription: boolean;
  registerTitle: (present: boolean) => void;
  registerDescription: (present: boolean) => void;
  triggerRef: React.RefObject<HTMLElement | null>;
}

const DialogContext = React.createContext<DialogContextValue | null>(null);

const useIsoLayoutEffect =
  typeof window !== "undefined" ? React.useLayoutEffect : React.useEffect;

function useDialogContext(part: string): DialogContextValue {
  const ctx = React.useContext(DialogContext);
  if (!ctx) throw new Error(`${part} must be used within a Dialog root`);
  return ctx;
}

export interface DialogRootProps {
  children?: React.ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  "data-slot"?: string;
}

function makeRoot(variant: DialogVariant) {
  return function DialogRoot({
    children,
    open: controlledOpen,
    defaultOpen = false,
    onOpenChange,
    modal = true,
  }: DialogRootProps) {
    const [uncontrolledOpen, setUncontrolledOpen] =
      React.useState(defaultOpen);
    const open = controlledOpen ?? uncontrolledOpen;
    const [hasTitle, setHasTitle] = React.useState(false);
    const [hasDescription, setHasDescription] = React.useState(false);
    const triggerRef = React.useRef<HTMLElement | null>(null);
    const baseId = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
    const setOpen = React.useCallback(
      (next: boolean) => {
        if (controlledOpen === undefined) setUncontrolledOpen(next);
        onOpenChange?.(next);
      },
      [controlledOpen, onOpenChange],
    );
    const value = React.useMemo<DialogContextValue>(
      () => ({
        variant,
        open,
        modal,
        setOpen,
        contentId: `nexus-${variant}-${baseId}`,
        titleId: `nexus-${variant}-title-${baseId}`,
        descriptionId: `nexus-${variant}-description-${baseId}`,
        hasTitle,
        hasDescription,
        registerTitle: setHasTitle,
        registerDescription: setHasDescription,
        triggerRef,
      }),
      [open, modal, setOpen, baseId, hasTitle, hasDescription],
    );
    return (
      <DialogContext.Provider value={value}>{children}</DialogContext.Provider>
    );
  };
}

export const DialogRootPrimitive = makeRoot("dialog");
export const AlertDialogRootPrimitive = makeRoot("alert-dialog");

export interface DialogTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
}

export function DialogTriggerPrimitive({
  asChild = false,
  onClick,
  ref,
  ...props
}: DialogTriggerProps & { ref?: React.Ref<HTMLElement> }) {
  const ctx = useDialogContext("DialogTrigger");
  const { triggerRef } = ctx;
  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    onClick?.(event as React.MouseEvent<HTMLButtonElement>);
    if (!event.defaultPrevented) ctx.setOpen(true);
  };
  const shared = {
    ...props,
    type: props.type ?? ("button" as const),
    "aria-haspopup": "dialog" as const,
    "aria-expanded": ctx.open,
    "aria-controls": ctx.contentId,
    "data-state": ctx.open ? "open" : "closed",
    onClick: handleClick,
    ref: (node: HTMLElement | null) => {
      triggerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref && typeof ref === "object") {
        (ref as { current: HTMLElement | null }).current = node;
      }
    },
  };
  if (asChild) return <Slot {...shared} />;
  return <button {...shared} />;
}

export function DialogPortalPrimitive({
  children,
  container,
  forceMount = false,
}: {
  children?: React.ReactNode;
  container?: HTMLElement | null;
  forceMount?: boolean;
  "data-slot"?: string;
}) {
  const ctx = useDialogContext("DialogPortal");
  if (!ctx.open && !forceMount) return null;
  if (typeof document === "undefined") return null;
  return createPortal(children, container ?? document.body);
}

export interface DialogOverlayProps extends React.HTMLAttributes<HTMLDivElement> {
  asChild?: boolean;
  forceMount?: boolean;
}

export function DialogOverlayPrimitive({
  asChild = false,
  forceMount = false,
  ref,
  ...props
}: DialogOverlayProps & { ref?: React.Ref<HTMLDivElement> }) {
  const ctx = useDialogContext("DialogOverlay");
  if (!ctx.open && !forceMount) return null;
  const shared = {
    ...props,
    "data-state": ctx.open ? "open" : "closed",
    ref,
  };
  if (asChild) return <Slot {...shared} />;
  return <div {...shared} />;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function focusableWithin(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      (el.getClientRects().length > 0 || el === document.activeElement),
  );
}

export interface DialogContentProps extends React.HTMLAttributes<HTMLDivElement> {
  asChild?: boolean;
  forceMount?: boolean;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onPointerDownOutside?: (event: PointerEvent) => void;
  onFocusOutside?: (event: FocusEvent) => void;
  onInteractOutside?: (event: PointerEvent | FocusEvent) => void;
}

export function DialogContentPrimitive({
  asChild = false,
  forceMount = false,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onPointerDownOutside,
  onFocusOutside,
  onInteractOutside,
  ref,
  ...props
}: DialogContentProps & { ref?: React.Ref<HTMLDivElement> }) {
  const ctx = useDialogContext("DialogContent");
  const { open, modal, variant, setOpen } = ctx;
  const alert = variant === "alert-dialog";
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const previouslyFocused = React.useRef<HTMLElement | null>(null);
  const wasOpen = React.useRef(false);

  // Initial focus on open, focus return on close.
  React.useEffect(() => {
    if (open && !wasOpen.current) {
      wasOpen.current = true;
      previouslyFocused.current =
        ctx.triggerRef.current ??
        (document.activeElement as HTMLElement | null);
      const event = new Event("nexus-dialog-open-auto-focus", {
        cancelable: true,
      });
      onOpenAutoFocus?.(event);
      if (!event.defaultPrevented && contentRef.current) {
        const items = focusableWithin(contentRef.current);
        const cancelIndex = items.findIndex((el) =>
          el.hasAttribute("data-nexus-dialog-cancel"),
        );
        const index = dialogInitialFocusIndex(alert, cancelIndex, items.length);
        (index >= 0 ? items[index] : contentRef.current).focus();
      }
    } else if (!open && wasOpen.current) {
      wasOpen.current = false;
      const event = new Event("nexus-dialog-close-auto-focus", {
        cancelable: true,
      });
      onCloseAutoFocus?.(event);
      if (!event.defaultPrevented) {
        const target = previouslyFocused.current;
        if (target && document.contains(target)) target.focus();
      }
      previouslyFocused.current = null;
    }
  }, [open, alert, ctx.triggerRef, onOpenAutoFocus, onCloseAutoFocus]);

  // Escape, focus trap, outside interaction, scroll lock, aria-hide.
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onEscapeKeyDown?.(event);
        if (!event.defaultPrevented && dialogDismisses("escape", alert)) {
          event.preventDefault();
          setOpen(false);
        }
        return;
      }
      if (event.key === "Tab" && modal && contentRef.current) {
        const items = focusableWithin(contentRef.current);
        const current = items.indexOf(
          document.activeElement as HTMLElement,
        );
        const next = dialogTrapIndex(items.length, current, event.shiftKey);
        event.preventDefault();
        if (next >= 0) items[next].focus();
        else contentRef.current.focus();
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const content = contentRef.current;
      if (!content || content.contains(event.target as Node)) return;
      onPointerDownOutside?.(event);
      onInteractOutside?.(event);
      if (!event.defaultPrevented && modal && dialogDismisses("outside", alert)) {
        setOpen(false);
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      const content = contentRef.current;
      if (!content || content.contains(event.target as Node)) return;
      onFocusOutside?.(event);
      onInteractOutside?.(event);
      if (!event.defaultPrevented && modal) {
        const items = focusableWithin(content);
        (items[0] ?? content).focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);

    let restoreScroll: (() => void) | undefined;
    const hiddenSiblings: Array<{ el: Element; had: boolean }> = [];
    if (modal) {
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      restoreScroll = () => {
        document.body.style.overflow = previousOverflow;
      };
      const content = contentRef.current;
      if (content) {
        let node: HTMLElement | null = content;
        while (node && node.parentElement && node !== document.body) {
          for (const sibling of Array.from(node.parentElement.children)) {
            if (sibling !== node && !sibling.contains(content)) {
              hiddenSiblings.push({
                el: sibling,
                had: sibling.hasAttribute("aria-hidden"),
              });
              sibling.setAttribute("aria-hidden", "true");
            }
          }
          node = node.parentElement;
        }
      }
    }
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      restoreScroll?.();
      for (const { el, had } of hiddenSiblings) {
        if (!had) el.removeAttribute("aria-hidden");
      }
    };
  }, [
    open,
    modal,
    alert,
    setOpen,
    onEscapeKeyDown,
    onPointerDownOutside,
    onFocusOutside,
    onInteractOutside,
  ]);

  if (!open && !forceMount) return null;
  const shared = {
    ...props,
    id: props.id ?? ctx.contentId,
    role: alert ? ("alertdialog" as const) : ("dialog" as const),
    "aria-modal": modal || undefined,
    "aria-labelledby":
      props["aria-labelledby"] ??
      (ctx.hasTitle ? ctx.titleId : undefined),
    "aria-describedby":
      props["aria-describedby"] ??
      (ctx.hasDescription ? ctx.descriptionId : undefined),
    "data-state": open ? "open" : "closed",
    tabIndex: props.tabIndex ?? -1,
    ref: (node: HTMLDivElement | null) => {
      contentRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref && typeof ref === "object") {
        (ref as { current: HTMLDivElement | null }).current = node;
      }
    },
  };
  if (asChild) return <Slot {...shared} />;
  return <div {...shared} />;
}

export interface DialogTitleProps extends React.HTMLAttributes<HTMLHeadingElement> {
  asChild?: boolean;
}

export function DialogTitlePrimitive({
  asChild = false,
  ref,
  ...props
}: DialogTitleProps & { ref?: React.Ref<HTMLHeadingElement> }) {
  const ctx = useDialogContext("DialogTitle");
  const register = ctx.registerTitle;
  useIsoLayoutEffect(() => {
    register(true);
    return () => register(false);
  }, [register]);
  const shared = { ...props, id: props.id ?? ctx.titleId, ref };
  if (asChild) return <Slot {...shared} />;
  return <h2 {...shared} />;
}

export interface DialogDescriptionProps extends React.HTMLAttributes<HTMLParagraphElement> {
  asChild?: boolean;
}

export function DialogDescriptionPrimitive({
  asChild = false,
  ref,
  ...props
}: DialogDescriptionProps & { ref?: React.Ref<HTMLParagraphElement> }) {
  const ctx = useDialogContext("DialogDescription");
  const register = ctx.registerDescription;
  useIsoLayoutEffect(() => {
    register(true);
    return () => register(false);
  }, [register]);
  const shared = { ...props, id: props.id ?? ctx.descriptionId, ref };
  if (asChild) return <Slot {...shared} />;
  return <p {...shared} />;
}

export interface DialogCloseProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
}

function makeClose(kind: "close" | "action" | "cancel") {
  return function DialogClosePrimitive({
    asChild = false,
    onClick,
    ref,
    ...props
  }: DialogCloseProps & { ref?: React.Ref<HTMLButtonElement> }) {
    const ctx = useDialogContext("DialogClose");
    const handleClick = (event: React.MouseEvent<HTMLElement>) => {
      onClick?.(event as React.MouseEvent<HTMLButtonElement>);
      if (!event.defaultPrevented && dialogDismisses("close", false)) {
        ctx.setOpen(false);
      }
    };
    const shared = {
      ...props,
      type: props.type ?? ("button" as const),
      ...(kind === "cancel"
        ? { "data-nexus-dialog-cancel": "" }
        : {}),
      onClick: handleClick,
      ref,
    };
    if (asChild) return <Slot {...shared} />;
    return <button {...shared} />;
  };
}

export const DialogClosePrimitive = makeClose("close");
export const AlertDialogActionPrimitive = makeClose("action");
export const AlertDialogCancelPrimitive = makeClose("cancel");
