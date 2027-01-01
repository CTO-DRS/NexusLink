"use client";

// NexusLink owned overlay plumbing (§54): anchored fixed-position
// placement with flip-and-clamp from the pure core, outside
// dismissal, and body scroll lock for modal layers. Shared by
// popover, menu, context-menu and select primitives.

import * as React from "react";

import {
  overlayPlacement,
  type TooltipPlacement,
  type TooltipSide,
} from "./nexus-core";

export type OverlaySide = TooltipSide;
export type OverlayAlign = "start" | "center" | "end";

/** mergeRefs كهُك: يمرر المراجع إلى هُك لا إلى دالة أثناء الرندر (قاعدة refs)، والاستدعاء عند الالتزام فقط. */
export function useMergedRef<T>(
  a: React.Ref<T> | undefined,
  b: React.Ref<T> | undefined,
): (node: T | null) => void {
  return React.useCallback(
    (node: T | null) => {
      for (const r of [a, b]) {
        if (typeof r === "function") (r as (n: T | null) => void)(node);
        else if (r && typeof r === "object") (r as { current: T | null }).current = node;
      }
    },
    [a, b],
  );
}

export function mergeRefs<T>(
  ...refs: Array<React.Ref<T> | undefined>
): (node: T | null) => void {
  return (node) => {
    for (const ref of refs) {
      if (typeof ref === "function") {
        (ref as (n: T | null) => void)(node);
      } else if (ref && typeof ref === "object") {
        (ref as { current: T | null }).current = node;
      }
    }
  };
}

export function useControllable<T>(
  controlled: T | undefined,
  defaultValue: T,
  onChange?: (value: T) => void,
): [T, (next: T) => void] {
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue);
  const value = controlled ?? uncontrolled;
  const setValue = React.useCallback(
    (next: T) => {
      if (controlled === undefined) setUncontrolled(next);
      onChange?.(next);
    },
    [controlled, onChange],
  );
  return [value, setValue];
}

export function useId(prefix: string): string {
  const raw = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return `${prefix}-${raw}`;
}

export function directionOf(node: HTMLElement | null): "ltr" | "rtl" {
  if (!node || typeof getComputedStyle === "undefined") return "ltr";
  return getComputedStyle(node).direction === "rtl" ? "rtl" : "ltr";
}

export interface AnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Measures trigger + content while open and keeps the content
 * anchored on scroll/resize. `anchor` may be an element ref or a
 * fixed point rect (context menu). Returns null until measured;
 * callers render hidden meanwhile so there is no flash at 0,0.
 */
export function useAnchoredPlacement(options: {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  anchorPoint?: AnchorRect | null;
  contentRef: React.RefObject<HTMLElement | null>;
  side: OverlaySide;
  sideOffset: number;
  align: OverlayAlign;
  alignOffset: number;
  collisionPadding: number;
  avoidCollisions: boolean;
}): TooltipPlacement | null {
  const {
    open,
    anchorRef,
    anchorPoint,
    contentRef,
    side,
    sideOffset,
    align,
    alignOffset,
    collisionPadding,
    avoidCollisions,
  } = options;
  const [placement, setPlacement] = React.useState<TooltipPlacement | null>(
    null,
  );

  const measure = React.useCallback(() => {
    const content = contentRef.current;
    if (!content) return;
    const anchor = anchorRef.current;
    const rect: AnchorRect | null = anchorPoint
      ? anchorPoint
      : anchor
        ? (() => {
            const r = anchor.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          })()
        : null;
    if (!rect) return;
    const dir = directionOf(anchor ?? content);
    const placed = overlayPlacement(
      rect,
      { width: content.offsetWidth, height: content.offsetHeight },
      side,
      sideOffset,
      align,
      { width: window.innerWidth, height: window.innerHeight },
      collisionPadding,
      dir,
      avoidCollisions,
    );
    // alignOffset shifts along the alignment axis, logically.
    if (alignOffset !== 0) {
      if (placed.side === "top" || placed.side === "bottom") {
        placed.x += dir === "rtl" ? -alignOffset : alignOffset;
      } else {
        placed.y += alignOffset;
      }
    }
    setPlacement((prev) =>
      prev &&
      prev.x === placed.x &&
      prev.y === placed.y &&
      prev.side === placed.side
        ? prev
        : placed,
    );
  }, [
    anchorRef,
    anchorPoint,
    contentRef,
    side,
    sideOffset,
    align,
    alignOffset,
    collisionPadding,
    avoidCollisions,
  ]);

  React.useLayoutEffect(() => {
    // مغلق: لا setState متزامن هنا — القيمة المعادة null عند الإغلاق، وأول قياس يسبق الرسم
    if (!open) return;
    measure();
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [open, measure]);

  return open ? placement : null;
}

export function overlayStyle(
  placement: TooltipPlacement | null,
  style?: React.CSSProperties,
): React.CSSProperties {
  return {
    position: "fixed",
    left: placement?.x ?? 0,
    top: placement?.y ?? 0,
    visibility: placement ? "visible" : "hidden",
    ...style,
  };
}

/**
 * Calls `onOutside` for pointerdown/focusin outside every element
 * matching `insideSelector` (content portals of one root share a
 * marker, so submenus count as inside) and outside the trigger.
 */
export function useOutsideDismiss(options: {
  open: boolean;
  insideSelector: string;
  triggerRef: React.RefObject<HTMLElement | null>;
  onPointerDownOutside?: (event: PointerEvent) => void;
  onFocusOutside?: (event: FocusEvent) => void;
  onOutside: (source: "pointer" | "focus") => void;
}): void {
  const { open, insideSelector, triggerRef, onOutside } = options;
  const handlers = React.useRef(options);
  // latest-ref بعد الالتزام لا أثناء الرندر
  React.useLayoutEffect(() => {
    handlers.current = options;
  });

  React.useEffect(() => {
    if (!open) return;
    const isInside = (target: EventTarget | null): boolean => {
      if (!(target instanceof Node)) return false;
      if (triggerRef.current?.contains(target)) return true;
      const el =
        target instanceof Element ? target : target.parentElement;
      return Boolean(el?.closest(insideSelector));
    };
    const onPointerDown = (event: PointerEvent) => {
      if (isInside(event.target)) return;
      handlers.current.onPointerDownOutside?.(event);
      if (!event.defaultPrevented) onOutside("pointer");
    };
    const onFocusIn = (event: FocusEvent) => {
      if (isInside(event.target)) return;
      handlers.current.onFocusOutside?.(event);
      if (!event.defaultPrevented) onOutside("focus");
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
    };
  }, [open, insideSelector, triggerRef, onOutside]);
}

let scrollLocks = 0;
let savedOverflow = "";

/** Locks body scroll while a modal layer is open (ref-counted). */
export function useScrollLock(active: boolean): void {
  React.useEffect(() => {
    if (!active) return;
    if (scrollLocks === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLocks++;
    return () => {
      scrollLocks--;
      if (scrollLocks === 0) document.body.style.overflow = savedOverflow;
    };
  }, [active]);
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function focusableInside(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
  );
}
