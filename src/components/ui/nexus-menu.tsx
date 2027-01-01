"use client";

// NexusLink owned DropdownMenu (§54): trigger toggles an anchored
// portal menu; arrows/Home/End/Page/typeahead navigate, Enter or
// Space activates, Escape closes back to the trigger, outside
// pointer/focus dismisses, submenus open toward inline-end.

import * as React from "react";
import { createPortal } from "react-dom";

import { submenuSide } from "./nexus-core";
import {
  focusMenuItem,
  handleMenuKeyDown,
  MenuContext,
  SubContext,
  useMenu,
  type MenuContextValue,
} from "./nexus-menu-shared";
import {
  directionOf,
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

export {
  MenuCheckboxItemPrimitive,
  MenuGroupPrimitive,
  MenuItemIndicatorPrimitive,
  MenuItemPrimitive,
  MenuLabelPrimitive,
  MenuPortalPrimitive,
  MenuRadioGroupPrimitive,
  MenuRadioItemPrimitive,
  MenuSeparatorPrimitive,
  MenuSubPrimitive,
  MenuSubTriggerPrimitive,
  type MenuCheckboxItemProps,
  type MenuItemProps,
  type MenuRadioItemProps,
  type MenuSubTriggerProps,
} from "./nexus-menu-shared";

export interface MenuRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  dir?: "ltr" | "rtl";
  children?: React.ReactNode;
  [key: `data-${string}`]: string | undefined;
}

export function MenuRootPrimitive({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  modal = true,
  children,
}: MenuRootProps) {
  const [open, setOpen] = useControllable(controlled, defaultOpen, onOpenChange);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const openFocus = React.useRef<"first" | "last" | "none">("first");
  const rootId = useId("nexus-menu");
  const closeAndFocusTrigger = React.useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, [setOpen]);
  const ctx = React.useMemo<MenuContextValue>(
    () => ({
      open,
      setOpen,
      rootId,
      contentId: `${rootId}-content`,
      triggerRef,
      openFocus,
      closeAndFocusTrigger,
    }),
    [open, setOpen, rootId, closeAndFocusTrigger],
  );
  useScrollLock(open && modal);
  return <MenuContext.Provider value={ctx}>{children}</MenuContext.Provider>;
}

export interface MenuTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export function MenuTriggerPrimitive({
  asChild,
  onClick,
  onKeyDown,
  onPointerDown,
  ref,
  children,
  ...props
}: MenuTriggerProps) {
  const ctx = useMenu("DropdownMenuTrigger");
  const { triggerRef, openFocus: openFocusRef } = ctx;
  const mergedTriggerRef = useMergedRef(triggerRef, ref);
  const triggerProps = {
    ...props,
    ref: mergedTriggerRef,
    "aria-haspopup": "menu" as const,
    "aria-expanded": ctx.open,
    "aria-controls": ctx.contentId,
    "data-state": ctx.open ? "open" : "closed",
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      onPointerDown?.(event);
      // Toggle on pointerdown like Radix so the outside-dismiss
      // handler (capture) does not race the click.
      if (event.button === 0 && !event.defaultPrevented) {
        // Pointer open focuses the content, not an item (Radix).
        openFocusRef.current = "none";
        ctx.setOpen(!ctx.open);
      }
    },
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      // Keyboard click (detail 0) toggles here; pointer already did.
      if (event.detail === 0 && !event.defaultPrevented) {
        openFocusRef.current = "first";
        ctx.setOpen(!ctx.open);
      }
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        openFocusRef.current = "first";
        ctx.setOpen(true);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        openFocusRef.current = "last";
        ctx.setOpen(true);
      }
    },
  };
  if (asChild) return <Slot {...triggerProps}>{children}</Slot>;
  return (
    <button type="button" {...triggerProps}>
      {children}
    </button>
  );
}

export interface MenuContentProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "dir" | "onSelect"
> {
  side?: OverlaySide;
  sideOffset?: number;
  align?: OverlayAlign;
  alignOffset?: number;
  avoidCollisions?: boolean;
  collisionPadding?: number;
  forceMount?: boolean;
  loop?: boolean;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onPointerDownOutside?: (event: PointerEvent) => void;
  onFocusOutside?: (event: FocusEvent) => void;
  onInteractOutside?: (event: PointerEvent | FocusEvent) => void;
  onCloseAutoFocus?: (event: Event) => void;
  ref?: React.Ref<HTMLDivElement>;
}

export function MenuContentPrimitive({
  side = "bottom",
  sideOffset = 0,
  align = "center",
  alignOffset = 0,
  avoidCollisions = true,
  collisionPadding = 8,
  forceMount = false,
  loop: _loop = false,
  onEscapeKeyDown,
  onPointerDownOutside,
  onFocusOutside,
  onInteractOutside,
  onCloseAutoFocus,
  className,
  style,
  children,
  onKeyDown,
  ref,
  ...props
}: MenuContentProps) {
  const ctx = useMenu("DropdownMenuContent");
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const typeahead = React.useRef({ buffer: "", at: 0 });
  const placement = useAnchoredPlacement({
    open: ctx.open,
    anchorRef: ctx.triggerRef,
    contentRef,
    side,
    sideOffset,
    align,
    alignOffset,
    collisionPadding,
    avoidCollisions,
  });

  useOutsideDismiss({
    open: ctx.open,
    insideSelector: `[data-nexus-menu-root="${ctx.rootId}"]`,
    triggerRef: ctx.triggerRef,
    onPointerDownOutside: (event) => {
      onPointerDownOutside?.(event);
      onInteractOutside?.(event);
    },
    onFocusOutside: (event) => {
      onFocusOutside?.(event);
      onInteractOutside?.(event);
    },
    onOutside: () => ctx.setOpen(false),
  });

  React.useEffect(() => {
    if (!ctx.open) return;
    const content = contentRef.current;
    if (!content) return;
    if (ctx.openFocus.current !== "none") {
      focusMenuItem(content, ctx.openFocus.current);
    } else {
      content.focus();
    }
    // Focus once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.open]);

  if ((!ctx.open && !forceMount) || typeof document === "undefined") {
    return null;
  }
  const chosenSide = placement?.side ?? side;
  return createPortal(
    <div
      ref={mergeRefs(contentRef, ref)}
      role="menu"
      id={ctx.contentId}
      aria-orientation="vertical"
      tabIndex={-1}
      data-nexus-menu-root={ctx.rootId}
      data-side={chosenSide}
      data-align={align}
      data-state={ctx.open ? "open" : "closed"}
      dir={directionOf(ctx.triggerRef.current)}
      className={className}
      style={{
        ...overlayStyle(placement, style),
        ["--nexus-menu-content-available-height" as string]:
          "calc(100vh - 16px)",
        ["--nexus-menu-content-transform-origin" as string]:
          chosenSide === "bottom"
            ? "top center"
            : chosenSide === "top"
              ? "bottom center"
              : "center",
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        const content = contentRef.current;
        if (!content) return;
        if (event.key === "Escape") {
          onEscapeKeyDown?.(event.nativeEvent);
          if (event.defaultPrevented) return;
        }
        handleMenuKeyDown(event, content, {
          typeahead,
          onEscape: () => {
            const focusEvent = new Event("closeAutoFocus", {
              cancelable: true,
            });
            onCloseAutoFocus?.(focusEvent);
            if (focusEvent.defaultPrevented) ctx.setOpen(false);
            else ctx.closeAndFocusTrigger();
          },
          onTab: () => ctx.closeAndFocusTrigger(),
        });
      }}
      {...props}
    >
      {children}
    </div>,
    document.body,
  );
}

export interface MenuSubContentProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "dir" | "onSelect"
> {
  sideOffset?: number;
  alignOffset?: number;
  avoidCollisions?: boolean;
  collisionPadding?: number;
  forceMount?: boolean;
  loop?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

export function MenuSubContentPrimitive({
  sideOffset = 0,
  alignOffset = 0,
  avoidCollisions = true,
  collisionPadding = 8,
  forceMount = false,
  loop: _loop = false,
  className,
  style,
  children,
  onKeyDown,
  onPointerEnter,
  onPointerLeave,
  ref,
  ...props
}: MenuSubContentProps) {
  const ctx = useMenu("MenuSubContent");
  const sub = React.useContext(SubContext);
  if (!sub) throw new Error("MenuSubContent must be used within MenuSub");
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const typeahead = React.useRef({ buffer: "", at: 0 });
  const dir = directionOf(sub.triggerRef.current);
  const side = submenuSide(dir);
  const placement = useAnchoredPlacement({
    open: sub.open,
    anchorRef: sub.triggerRef,
    contentRef,
    side,
    sideOffset,
    align: "start",
    alignOffset,
    collisionPadding,
    avoidCollisions,
  });

  React.useEffect(() => {
    if (!sub.open) return;
    const trigger = sub.triggerRef.current;
    if (trigger?.getAttribute("data-nexus-sub-focus") === "first") {
      trigger.removeAttribute("data-nexus-sub-focus");
      const content = contentRef.current;
      if (content) focusMenuItem(content, "first");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sub.open]);

  if ((!sub.open && !forceMount) || typeof document === "undefined") {
    return null;
  }
  const chosenSide = placement?.side ?? side;
  const closeKey = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
  return createPortal(
    <div
      ref={mergeRefs(contentRef, ref)}
      role="menu"
      id={sub.contentId}
      aria-orientation="vertical"
      tabIndex={-1}
      data-nexus-menu-root={ctx.rootId}
      data-side={chosenSide}
      data-align="start"
      data-state={sub.open ? "open" : "closed"}
      dir={dir}
      className={className}
      style={{
        ...overlayStyle(placement, style),
        ["--nexus-menu-content-transform-origin" as string]:
          chosenSide === "right" ? "left center" : "right center",
      }}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        sub.cancelTimers();
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        sub.scheduleClose();
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        const content = contentRef.current;
        if (!content) return;
        handleMenuKeyDown(event, content, {
          typeahead,
          closeKey,
          onCloseKey: () => {
            sub.setOpen(false);
            sub.triggerRef.current?.focus();
          },
          onEscape: () => ctx.closeAndFocusTrigger(),
          onTab: () => ctx.closeAndFocusTrigger(),
        });
      }}
      {...props}
    >
      {children}
    </div>,
    document.body,
  );
}
