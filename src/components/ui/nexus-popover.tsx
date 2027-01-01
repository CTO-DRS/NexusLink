"use client";

// NexusLink owned Popover (§54): anchored portal content with
// flip-and-clamp placement, Escape/outside dismissal, focus into
// the content on open and back to the trigger on close, optional
// modal focus trap. Same surface the wrapper exposed over Radix.

import * as React from "react";
import { createPortal } from "react-dom";

import { dialogTrapIndex } from "./nexus-core";
import {
  directionOf,
  focusableInside,
  mergeRefs,
  useMergedRef,
  overlayStyle,
  useAnchoredPlacement,
  useControllable,
  useId,
  useOutsideDismiss,
  useScrollLock,
  type OverlayAlign,
  type OverlaySide,
} from "./nexus-overlay";
import { Slot } from "./nexus-primitives";

interface PopoverContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  modal: boolean;
  contentId: string;
  triggerRef: React.RefObject<HTMLElement | null>;
  anchorRef: React.RefObject<HTMLElement | null>;
  hasAnchor: React.RefObject<boolean>;
}

const PopoverContext = React.createContext<PopoverContextValue | null>(null);

function usePopover(part: string): PopoverContextValue {
  const ctx = React.useContext(PopoverContext);
  if (!ctx) throw new Error(`${part} must be used within Popover`);
  return ctx;
}

export interface PopoverRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  children?: React.ReactNode;
  [key: `data-${string}`]: string | undefined;
}

export function PopoverRootPrimitive({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  modal = false,
  children,
}: PopoverRootProps) {
  const [open, setOpen] = useControllable(controlled, defaultOpen, onOpenChange);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const anchorRef = React.useRef<HTMLElement | null>(null);
  const hasAnchor = React.useRef(false);
  const contentId = useId("nexus-popover");
  const ctx = React.useMemo<PopoverContextValue>(
    () => ({ open, setOpen, modal, contentId, triggerRef, anchorRef, hasAnchor }),
    [open, setOpen, modal, contentId],
  );
  return (
    <PopoverContext.Provider value={ctx}>{children}</PopoverContext.Provider>
  );
}

export interface PopoverTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export function PopoverTriggerPrimitive({
  asChild,
  onClick,
  ref,
  children,
  ...props
}: PopoverTriggerProps) {
  const ctx = usePopover("PopoverTrigger");
  const { triggerRef } = ctx;
  const mergedTriggerRef = useMergedRef(triggerRef, ref);
  const triggerProps = {
    ...props,
    ref: mergedTriggerRef,
    "aria-haspopup": "dialog" as const,
    "aria-expanded": ctx.open,
    "aria-controls": ctx.contentId,
    "data-state": ctx.open ? "open" : "closed",
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      if (!event.defaultPrevented) ctx.setOpen(!ctx.open);
    },
  };
  if (asChild) return <Slot {...triggerProps}>{children}</Slot>;
  return (
    <button type="button" {...triggerProps}>
      {children}
    </button>
  );
}

export interface PopoverAnchorProps extends React.HTMLAttributes<HTMLDivElement> {
  asChild?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export function PopoverAnchorPrimitive({
  asChild,
  ref,
  children,
  ...props
}: PopoverAnchorProps) {
  const ctx = usePopover("PopoverAnchor");
  const { hasAnchor: hasAnchorRef, anchorRef } = ctx;
  // التسجيل بعد الالتزام لا أثناء الرندر (قاعدة refs) — يسبق الرسم فلا وميض تموضع
  React.useLayoutEffect(() => {
    hasAnchorRef.current = true;
    return () => { hasAnchorRef.current = false; };
  }, [hasAnchorRef]);
  const mergedAnchorRef = useMergedRef(anchorRef, ref);
  const anchorProps = { ...props, ref: mergedAnchorRef };
  if (asChild) return <Slot {...anchorProps}>{children}</Slot>;
  return <div {...anchorProps}>{children}</div>;
}

export function PopoverPortalPrimitive({
  children,
}: {
  children?: React.ReactNode;
  container?: HTMLElement | null;
  [key: `data-${string}`]: string | undefined;
}) {
  return <>{children}</>;
}

export interface PopoverCloseProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export function PopoverClosePrimitive({
  asChild,
  onClick,
  ref,
  children,
  ...props
}: PopoverCloseProps) {
  const ctx = usePopover("PopoverClose");
  const closeProps = {
    ...props,
    ref: ref as React.Ref<HTMLButtonElement>,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      if (!event.defaultPrevented) {
        ctx.setOpen(false);
        ctx.triggerRef.current?.focus();
      }
    },
  };
  if (asChild) return <Slot {...closeProps}>{children}</Slot>;
  return (
    <button type="button" {...closeProps}>
      {children}
    </button>
  );
}

export interface PopoverContentProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "dir"
> {
  side?: OverlaySide;
  sideOffset?: number;
  align?: OverlayAlign;
  alignOffset?: number;
  avoidCollisions?: boolean;
  collisionPadding?: number;
  forceMount?: boolean;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onPointerDownOutside?: (event: PointerEvent) => void;
  onFocusOutside?: (event: FocusEvent) => void;
  onInteractOutside?: (event: PointerEvent | FocusEvent) => void;
  ref?: React.Ref<HTMLDivElement>;
}

export function PopoverContentPrimitive({
  side = "bottom",
  sideOffset = 0,
  align = "center",
  alignOffset = 0,
  avoidCollisions = true,
  collisionPadding = 8,
  forceMount = false,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onPointerDownOutside,
  onFocusOutside,
  onInteractOutside,
  className,
  style,
  children,
  onKeyDown,
  ref,
  ...props
}: PopoverContentProps) {
  const ctx = usePopover("PopoverContent");
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const anchorRef = ctx.hasAnchor.current ? ctx.anchorRef : ctx.triggerRef;
  const placement = useAnchoredPlacement({
    open: ctx.open,
    anchorRef,
    contentRef,
    side,
    sideOffset,
    align,
    alignOffset,
    collisionPadding,
    avoidCollisions,
  });
  useScrollLock(ctx.open && ctx.modal);

  const close = React.useCallback(
    (focusTrigger: boolean) => {
      ctx.setOpen(false);
      if (focusTrigger) {
        const event = new Event("closeAutoFocus", { cancelable: true });
        onCloseAutoFocus?.(event);
        if (!event.defaultPrevented) ctx.triggerRef.current?.focus();
      }
    },
    [ctx, onCloseAutoFocus],
  );

  useOutsideDismiss({
    open: ctx.open,
    insideSelector: `[data-nexus-popover-root="${ctx.contentId}"]`,
    triggerRef: ctx.triggerRef,
    onPointerDownOutside: (event) => {
      onPointerDownOutside?.(event);
      onInteractOutside?.(event);
    },
    onFocusOutside: (event) => {
      onFocusOutside?.(event);
      onInteractOutside?.(event);
    },
    onOutside: () => close(false),
  });

  React.useEffect(() => {
    if (!ctx.open) return;
    const event = new Event("openAutoFocus", { cancelable: true });
    onOpenAutoFocus?.(event);
    if (event.defaultPrevented) return;
    const content = contentRef.current;
    if (!content) return;
    const first = focusableInside(content)[0];
    (first ?? content).focus();
    // Focus once per open, not on every handler identity change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.open]);

  if ((!ctx.open && !forceMount) || typeof document === "undefined") {
    return null;
  }
  const chosenSide = placement?.side ?? side;
  return createPortal(
    <div
      ref={mergeRefs(contentRef, ref)}
      role="dialog"
      id={ctx.contentId}
      aria-modal={ctx.modal || undefined}
      tabIndex={-1}
      data-nexus-popover-root={ctx.contentId}
      data-side={chosenSide}
      data-align={align}
      data-state={ctx.open ? "open" : "closed"}
      dir={directionOf(ctx.triggerRef.current)}
      className={className}
      style={{
        ...overlayStyle(placement, style),
        ["--nexus-popover-content-transform-origin" as string]:
          chosenSide === "bottom"
            ? "top center"
            : chosenSide === "top"
              ? "bottom center"
              : "center",
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        if (event.key === "Escape") {
          onEscapeKeyDown?.(event.nativeEvent);
          if (!event.defaultPrevented) {
            event.preventDefault();
            close(true);
          }
        } else if (event.key === "Tab" && ctx.modal) {
          const content = contentRef.current;
          if (!content) return;
          const items = focusableInside(content);
          const current = items.indexOf(
            document.activeElement as HTMLElement,
          );
          const next = dialogTrapIndex(items.length, current, event.shiftKey);
          event.preventDefault();
          if (next >= 0) items[next].focus();
          else content.focus();
        }
      }}
      {...props}
    >
      {children}
    </div>,
    document.body,
  );
}
