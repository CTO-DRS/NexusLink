"use client";

// NexusLink owned ContextMenu (§54): right-click, long-press or
// Shift+F10 opens the shared menu engine at the pointer point,
// flipped and clamped inside the viewport. Items, submenus and
// keyboard behaviour come from nexus-menu-shared.

import * as React from "react";
import { createPortal } from "react-dom";

import {
  focusMenuItem,
  handleMenuKeyDown,
  MenuContext,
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
  type AnchorRect,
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
export { MenuSubContentPrimitive } from "./nexus-menu";

interface ContextMenuState {
  point: AnchorRect | null;
  setPoint: (point: AnchorRect | null) => void;
}

const ContextMenuPoint = React.createContext<ContextMenuState>({
  point: null,
  setPoint: () => {},
});

export interface ContextMenuRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
  dir?: "ltr" | "rtl";
  children?: React.ReactNode;
  [key: `data-${string}`]: string | undefined;
}

export function ContextMenuRootPrimitive({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  modal = true,
  children,
}: ContextMenuRootProps) {
  const [open, setOpen] = useControllable(controlled, defaultOpen, onOpenChange);
  const [point, setPoint] = React.useState<AnchorRect | null>(null);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const openFocus = React.useRef<"first" | "last" | "none">("first");
  const rootId = useId("nexus-context-menu");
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
  const pointValue = React.useMemo(
    () => ({ point, setPoint }),
    [point],
  );
  useScrollLock(open && modal);
  return (
    <MenuContext.Provider value={ctx}>
      <ContextMenuPoint.Provider value={pointValue}>
        {children}
      </ContextMenuPoint.Provider>
    </MenuContext.Provider>
  );
}

export interface ContextMenuTriggerProps extends React.HTMLAttributes<HTMLDivElement> {
  asChild?: boolean;
  disabled?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export function ContextMenuTriggerPrimitive({
  asChild,
  disabled = false,
  onContextMenu,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onKeyDown,
  ref,
  children,
  ...props
}: ContextMenuTriggerProps) {
  const ctx = useMenu("ContextMenuTrigger");
  const { setPoint } = React.useContext(ContextMenuPoint);
  const { triggerRef, openFocus: openFocusRef } = ctx;
  const mergedTriggerRef = useMergedRef(triggerRef, ref);
  const pressTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressAt = React.useRef<{ x: number; y: number } | null>(null);

  const cancelPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    pressAt.current = null;
  };
  const suppressClick = React.useRef(false);
  const openAt = (x: number, y: number, focusFirst = false) => {
    setPoint({ x, y, width: 0, height: 0 });
    openFocusRef.current = focusFirst ? "first" : "none";
    ctx.setOpen(true);
  };

  const triggerProps = {
    ...props,
    ref: mergedTriggerRef,
    "data-state": ctx.open ? "open" : "closed",
    onClickCapture: (event: React.MouseEvent<HTMLDivElement>) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    "data-disabled": disabled ? "" : undefined,
    onContextMenu: (event: React.MouseEvent<HTMLDivElement>) => {
      onContextMenu?.(event);
      if (disabled || event.defaultPrevented) return;
      event.preventDefault();
      openAt(event.clientX, event.clientY);
    },
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerDown?.(event);
      if (disabled || event.pointerType !== "touch") return;
      pressAt.current = { x: event.clientX, y: event.clientY };
      pressTimer.current = setTimeout(() => {
        if (pressAt.current) {
          // The release click must not also open the row.
          suppressClick.current = true;
          openAt(pressAt.current.x, pressAt.current.y);
        }
      }, 700);
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerMove?.(event);
      const at = pressAt.current;
      if (
        at &&
        Math.hypot(event.clientX - at.x, event.clientY - at.y) > 10
      ) {
        cancelPress();
      }
    },
    onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerUp?.(event);
      cancelPress();
    },
    onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerCancel?.(event);
      cancelPress();
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(event);
      if (disabled || event.defaultPrevented) return;
      if (
        event.key === "ContextMenu" ||
        (event.key === "F10" && event.shiftKey)
      ) {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        openAt(rect.x, rect.y + rect.height, true);
      }
    },
  };
  React.useEffect(() => cancelPress, []);
  if (asChild) return <Slot {...triggerProps}>{children}</Slot>;
  return <div {...triggerProps}>{children}</div>;
}

export interface ContextMenuContentProps extends Omit<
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

export function ContextMenuContentPrimitive({
  side = "bottom",
  sideOffset = 2,
  align = "start",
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
}: ContextMenuContentProps) {
  const ctx = useMenu("ContextMenuContent");
  const { point } = React.useContext(ContextMenuPoint);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const typeahead = React.useRef({ buffer: "", at: 0 });
  const placement = useAnchoredPlacement({
    open: ctx.open,
    anchorRef: ctx.triggerRef,
    anchorPoint: point,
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
    if (ctx.openFocus.current === "first") focusMenuItem(content, "first");
    else content.focus();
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
          chosenSide === "bottom" ? "top start" : "bottom start",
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
