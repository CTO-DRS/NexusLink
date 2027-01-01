"use client";

// NexusLink owned Tooltip (§54): hover/focus open with provider
// delay, Escape and blur close, hoverable content, portal with
// flip-and-clamp placement from the pure core. Trigger keeps its
// own element via Slot; aria-describedby links it to the content.

import * as React from "react";
import { createPortal } from "react-dom";

import {
  tooltipPlacement,
  type TooltipSide,
} from "./nexus-core";
import { Slot } from "./nexus-primitives";

interface ProviderValue {
  delayDuration: number;
  skipDelayDuration: number;
  lastClosedAt: React.MutableRefObject<number>;
}

const ProviderContext = React.createContext<ProviderValue>({
  delayDuration: 700,
  skipDelayDuration: 300,
  lastClosedAt: { current: 0 },
});

export function TooltipProviderPrimitive({
  delayDuration = 700,
  skipDelayDuration = 300,
  children,
}: {
  delayDuration?: number;
  skipDelayDuration?: number;
  children?: React.ReactNode;
}) {
  const lastClosedAt = React.useRef(0);
  const value = React.useMemo(
    () => ({ delayDuration, skipDelayDuration, lastClosedAt }),
    [delayDuration, skipDelayDuration],
  );
  return (
    <ProviderContext.Provider value={value}>{children}</ProviderContext.Provider>
  );
}

interface TooltipContextValue {
  open: boolean;
  instant: boolean;
  contentId: string;
  triggerRef: React.MutableRefObject<HTMLElement | null>;
  scheduleOpen: () => void;
  openNow: () => void;
  scheduleClose: () => void;
  closeNow: () => void;
  cancelClose: () => void;
}

const TooltipContext = React.createContext<TooltipContextValue | null>(null);

function useTooltip(part: string): TooltipContextValue {
  const ctx = React.useContext(TooltipContext);
  if (!ctx) throw new Error(`${part} must be used within Tooltip`);
  return ctx;
}

export function TooltipRoot({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  delayDuration,
  disableHoverableContent = false,
  children,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  delayDuration?: number;
  disableHoverableContent?: boolean;
  children?: React.ReactNode;
}) {
  const provider = React.useContext(ProviderContext);
  const { lastClosedAt: lastClosedRef } = provider;
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen);
  const open = controlled ?? uncontrolled;
  const [instant, setInstant] = React.useState(false);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const openTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const contentId = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const setOpen = React.useCallback(
    (next: boolean, isInstant: boolean) => {
      if (controlled === undefined) setUncontrolled(next);
      if (next) setInstant(isInstant);
      else lastClosedRef.current = Date.now();
      onOpenChange?.(next);
    },
    [controlled, onOpenChange, lastClosedRef],
  );

  const clearTimers = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openTimer.current = null;
    closeTimer.current = null;
  };

  const ctx = React.useMemo<TooltipContextValue>(
    () => ({
      open,
      instant,
      contentId,
      triggerRef,
      scheduleOpen: () => {
        clearTimers();
        const sinceClose = Date.now() - provider.lastClosedAt.current;
        const skip = sinceClose < provider.skipDelayDuration;
        const delay = skip ? 0 : (delayDuration ?? provider.delayDuration);
        if (delay <= 0) setOpen(true, skip);
        else openTimer.current = setTimeout(() => setOpen(true, false), delay);
      },
      openNow: () => {
        clearTimers();
        setOpen(true, true);
      },
      scheduleClose: () => {
        if (openTimer.current) clearTimeout(openTimer.current);
        openTimer.current = null;
        if (disableHoverableContent) {
          setOpen(false, false);
          return;
        }
        closeTimer.current = setTimeout(() => setOpen(false, false), 120);
      },
      closeNow: () => {
        clearTimers();
        setOpen(false, false);
      },
      cancelClose: () => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
        closeTimer.current = null;
      },
    }),
    [open, instant, contentId, provider, delayDuration, disableHoverableContent, setOpen],
  );

  React.useEffect(() => clearTimers, []);
  return <TooltipContext.Provider value={ctx}>{children}</TooltipContext.Provider>;
}

export interface TooltipTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export function TooltipTriggerPrimitive({
  asChild,
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onBlur,
  onKeyDown,
  ref,
  children,
  ...props
}: TooltipTriggerProps) {
  const ctx = useTooltip("TooltipTrigger");
  const { triggerRef } = ctx;
  const setRef = (node: HTMLElement | null) => {
    triggerRef.current = node;
    if (typeof ref === "function") (ref as (n: HTMLElement | null) => void)(node);
    else if (ref && typeof ref === "object") {
      (ref as { current: HTMLElement | null }).current = node;
    }
  };
  const triggerProps = {
    ...props,
    ref: setRef,
    "aria-describedby": ctx.open ? ctx.contentId : undefined,
    "data-state": ctx.open
      ? ctx.instant
        ? "instant-open"
        : "delayed-open"
      : "closed",
    onPointerEnter: (event: React.PointerEvent<HTMLButtonElement>) => {
      onPointerEnter?.(event);
      if (event.pointerType !== "touch") ctx.scheduleOpen();
    },
    onPointerLeave: (event: React.PointerEvent<HTMLButtonElement>) => {
      onPointerLeave?.(event);
      ctx.scheduleClose();
    },
    onFocus: (event: React.FocusEvent<HTMLButtonElement>) => {
      onFocus?.(event);
      ctx.openNow();
    },
    onBlur: (event: React.FocusEvent<HTMLButtonElement>) => {
      onBlur?.(event);
      ctx.closeNow();
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event);
      if (event.key === "Escape") ctx.closeNow();
    },
  };
  if (asChild) return <Slot {...triggerProps}>{children}</Slot>;
  return (
    <button type="button" {...triggerProps}>
      {children}
    </button>
  );
}

export interface TooltipContentProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "dir"
> {
  side?: TooltipSide;
  sideOffset?: number;
  align?: "start" | "center" | "end";
  alignOffset?: number;
  collisionPadding?: number;
  arrowClassName?: string;
  ref?: React.Ref<HTMLDivElement>;
}

export function TooltipContentPrimitive({
  side = "top",
  sideOffset = 0,
  align = "center",
  collisionPadding = 8,
  arrowClassName,
  className,
  style,
  children,
  onPointerEnter,
  onPointerLeave,
  ref,
  ...props
}: TooltipContentProps) {
  const ctx = useTooltip("TooltipContent");
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const [placement, setPlacement] = React.useState<{
    x: number;
    y: number;
    side: TooltipSide;
  } | null>(null);

  const measure = React.useCallback(() => {
    const trigger = ctx.triggerRef.current;
    const content = contentRef.current;
    if (!trigger || !content) return;
    const rect = trigger.getBoundingClientRect();
    const dir = getComputedStyle(trigger).direction === "rtl" ? "rtl" : "ltr";
    setPlacement(
      tooltipPlacement(
        { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        { width: content.offsetWidth, height: content.offsetHeight },
        side,
        sideOffset,
        align,
        { width: window.innerWidth, height: window.innerHeight },
        collisionPadding,
        dir,
      ),
    );
  }, [ctx.triggerRef, side, sideOffset, align, collisionPadding]);

  React.useLayoutEffect(() => {
    // مغلق: لا تصفير هنا — المكوّن يرجع null، وأول قياس عند الفتح يسبق الرسم (layout effect)
    if (!ctx.open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [ctx.open, measure]);

  if (!ctx.open || typeof document === "undefined") return null;
  const chosenSide = placement?.side ?? side;
  return createPortal(
    <div
      ref={(node) => {
        contentRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref && typeof ref === "object") {
          (ref as { current: HTMLDivElement | null }).current = node;
        }
      }}
      role="tooltip"
      id={ctx.contentId}
      data-side={chosenSide}
      data-align={align}
      data-state={ctx.instant ? "instant-open" : "delayed-open"}
      className={className}
      style={{
        position: "fixed",
        left: placement?.x ?? 0,
        top: placement?.y ?? 0,
        visibility: placement ? "visible" : "hidden",
        ...style,
      }}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        ctx.cancelClose();
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        ctx.scheduleClose();
      }}
      {...props}
    >
      {children}
      <span
        aria-hidden
        className={arrowClassName}
        style={{
          position: "absolute",
          ...(chosenSide === "top"
            ? { bottom: 0, left: "50%", translate: "-50% 50%" }
            : chosenSide === "bottom"
              ? { top: 0, left: "50%", translate: "-50% -50%" }
              : chosenSide === "left"
                ? { right: 0, top: "50%", translate: "50% -50%" }
                : { left: 0, top: "50%", translate: "-50% -50%" }),
        }}
      />
    </div>,
    document.body,
  );
}
