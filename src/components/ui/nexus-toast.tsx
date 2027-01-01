"use client";

// NexusLink owned toast primitives (§54): provider, viewport, root
// with auto-dismiss timer paused on hover/focus, swipe to dismiss,
// Escape close, F8 focus hotkey, live-region announcement. Swipe
// and timer decisions are pure core logic; direction is logical.

import * as React from "react";

import {
  toastLiveAttrs,
  toastRemainingMs,
  toastSwipeDismisses,
  type ToastSwipeDirection,
} from "./nexus-core";

export type { ToastSwipeDirection };

interface ToastProviderValue {
  duration: number;
  label: string;
  swipeDirection: ToastSwipeDirection;
  swipeThreshold: number;
  viewportRef: React.RefObject<HTMLOListElement | null>;
}

const ToastProviderContext = React.createContext<ToastProviderValue>({
  duration: 5000,
  label: "Notifications",
  swipeDirection: "right",
  swipeThreshold: 50,
  viewportRef: { current: null },
});

export interface ToastProviderProps {
  children?: React.ReactNode;
  duration?: number;
  label?: string;
  swipeDirection?: ToastSwipeDirection;
  swipeThreshold?: number;
  hotkey?: string[];
}

export function ToastProviderPrimitive({
  children,
  duration = 5000,
  label = "Notifications",
  swipeDirection = "right",
  swipeThreshold = 50,
  hotkey = ["F8"],
}: ToastProviderProps) {
  const viewportRef = React.useRef<HTMLOListElement | null>(null);
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!hotkey.includes(event.key)) return;
      const viewport = viewportRef.current;
      const first = viewport?.querySelector<HTMLElement>(
        "[data-nexus-toast-close], [data-nexus-toast-action]",
      );
      if (first) {
        event.preventDefault();
        first.focus();
      } else if (viewport) {
        event.preventDefault();
        viewport.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [hotkey]);
  const value = React.useMemo(
    () => ({ duration, label, swipeDirection, swipeThreshold, viewportRef }),
    [duration, label, swipeDirection, swipeThreshold],
  );
  return (
    <ToastProviderContext.Provider value={value}>
      {children}
    </ToastProviderContext.Provider>
  );
}

export interface ToastViewportProps extends React.OlHTMLAttributes<HTMLOListElement> {
  hotkey?: string[];
  label?: string;
  asChild?: boolean;
}

export const ToastViewportPrimitive = React.forwardRef<
  HTMLOListElement,
  ToastViewportProps
>(function ToastViewportPrimitive(
  { hotkey: _hotkey, label, asChild: _asChild, ...props },
  ref,
) {
  const provider = React.useContext(ToastProviderContext);
  const { viewportRef } = provider;
  return (
    <ol
      ref={(node) => {
        viewportRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref && typeof ref === "object") ref.current = node;
      }}
      aria-label={label ?? `${provider.label} (F8)`}
      tabIndex={-1}
      {...props}
    />
  );
});

interface ToastContextValue {
  close: () => void;
  titleId: string;
  descriptionId: string;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

function useToastContext(part: string) {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error(`${part} must be used within Toast`);
  return ctx;
}

export interface ToastRootProps extends Omit<
  React.LiHTMLAttributes<HTMLLIElement>,
  "onPause"
> {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  duration?: number;
  type?: "foreground" | "background";
  forceMount?: true;
  asChild?: boolean;
  onEscapeKeyDown?: (event: React.KeyboardEvent) => void;
  onPause?: () => void;
  onResume?: () => void;
  onSwipeStart?: (event: React.PointerEvent) => void;
  onSwipeMove?: (event: React.PointerEvent) => void;
  onSwipeCancel?: (event: React.PointerEvent) => void;
  onSwipeEnd?: (event: React.PointerEvent) => void;
}

export const ToastRootPrimitive = React.forwardRef<
  HTMLLIElement,
  ToastRootProps
>(function ToastRootPrimitive(
  {
    open: controlled,
    defaultOpen = true,
    onOpenChange,
    duration,
    type = "foreground",
    forceMount: _forceMount,
    asChild: _asChild,
    onEscapeKeyDown,
    onPause,
    onResume,
    onSwipeStart,
    onSwipeMove,
    onSwipeCancel,
    onSwipeEnd,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onMouseEnter,
    onMouseLeave,
    onFocus,
    onBlur,
    onKeyDown,
    style,
    children,
    ...props
  },
  ref,
) {
  const provider = React.useContext(ToastProviderContext);
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen);
  const open = controlled ?? uncontrolled;
  const [swipe, setSwipe] = React.useState<"move" | "cancel" | "end" | null>(
    null,
  );
  const [delta, setDelta] = React.useState({ x: 0, y: 0 });
  const startRef = React.useRef<{ x: number; y: number } | null>(null);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = React.useRef(0);
  const remainingRef = React.useRef(
    toastRemainingMs(duration ?? provider.duration, 0),
  );
  const titleId = React.useId();
  const descriptionId = React.useId();

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (controlled === undefined) setUncontrolled(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );
  const close = React.useCallback(() => setOpen(false), [setOpen]);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  const startTimer = React.useCallback(() => {
    clearTimer();
    const remaining = remainingRef.current;
    if (!Number.isFinite(remaining)) return;
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(close, remaining);
  }, [clearTimer, close]);

  const pause = React.useCallback(() => {
    if (!timerRef.current) return;
    remainingRef.current = toastRemainingMs(
      remainingRef.current,
      Date.now() - startedAtRef.current,
    );
    clearTimer();
    onPause?.();
  }, [clearTimer, onPause]);

  const resume = React.useCallback(() => {
    if (timerRef.current || !open) return;
    startTimer();
    onResume?.();
  }, [open, startTimer, onResume]);

  React.useEffect(() => {
    remainingRef.current = toastRemainingMs(duration ?? provider.duration, 0);
    if (open) startTimer();
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, duration, provider.duration]);

  const ctx = React.useMemo(
    () => ({ close, titleId, descriptionId }),
    [close, titleId, descriptionId],
  );
  const live = toastLiveAttrs(type);

  return (
    <ToastContext.Provider value={ctx}>
      <li
        ref={ref}
        role={live.role}
        aria-live={live["aria-live"]}
        aria-atomic
        aria-hidden={!open || undefined}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        data-state={open ? "open" : "closed"}
        data-swipe={swipe ?? undefined}
        tabIndex={0}
        style={
          {
            ...style,
            "--nexus-toast-swipe-move-x": `${delta.x}px`,
            "--nexus-toast-swipe-move-y": `${delta.y}px`,
            "--nexus-toast-swipe-end-x": `${delta.x}px`,
            "--nexus-toast-swipe-end-y": `${delta.y}px`,
            touchAction: "pan-y",
          } as React.CSSProperties
        }
        onMouseEnter={(event) => {
          onMouseEnter?.(event);
          pause();
        }}
        onMouseLeave={(event) => {
          onMouseLeave?.(event);
          resume();
        }}
        onFocus={(event) => {
          onFocus?.(event);
          pause();
        }}
        onBlur={(event) => {
          onBlur?.(event);
          if (!event.currentTarget.contains(event.relatedTarget as Node)) {
            resume();
          }
        }}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key === "Escape" && !event.defaultPrevented) {
            onEscapeKeyDown?.(event);
            if (!event.defaultPrevented) close();
          }
        }}
        onPointerDown={(event) => {
          onPointerDown?.(event);
          if (event.defaultPrevented) return;
          startRef.current = { x: event.clientX, y: event.clientY };
          setSwipe("move");
          onSwipeStart?.(event);
        }}
        onPointerMove={(event) => {
          onPointerMove?.(event);
          const start = startRef.current;
          if (!start) return;
          setDelta({ x: event.clientX - start.x, y: event.clientY - start.y });
          onSwipeMove?.(event);
        }}
        onPointerUp={(event) => {
          onPointerUp?.(event);
          const start = startRef.current;
          startRef.current = null;
          if (!start) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          const dir =
            getComputedStyle(event.currentTarget).direction === "rtl"
              ? "rtl"
              : "ltr";
          if (
            toastSwipeDismisses(
              dx,
              dy,
              provider.swipeDirection,
              provider.swipeThreshold,
              dir,
            )
          ) {
            setDelta({ x: dx, y: dy });
            setSwipe("end");
            onSwipeEnd?.(event);
            close();
          } else {
            setDelta({ x: 0, y: 0 });
            setSwipe("cancel");
            onSwipeCancel?.(event);
          }
        }}
        onPointerCancel={(event) => {
          onPointerCancel?.(event);
          startRef.current = null;
          setDelta({ x: 0, y: 0 });
          setSwipe("cancel");
          onSwipeCancel?.(event);
        }}
        {...props}
      >
        {children}
      </li>
    </ToastContext.Provider>
  );
});

export interface ToastActionProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  altText: string;
  asChild?: boolean;
}

export const ToastActionPrimitive = React.forwardRef<
  HTMLButtonElement,
  ToastActionProps
>(function ToastActionPrimitive(
  { altText, asChild: _asChild, onClick, type, ...props },
  ref,
) {
  const ctx = useToastContext("ToastAction");
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      aria-label={altText}
      data-nexus-toast-action
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) ctx.close();
      }}
      {...props}
    />
  );
});

export interface ToastCloseProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
}

export const ToastClosePrimitive = React.forwardRef<
  HTMLButtonElement,
  ToastCloseProps
>(function ToastClosePrimitive({ asChild: _asChild, onClick, type, ...props }, ref) {
  const ctx = useToastContext("ToastClose");
  return (
    <button
      ref={ref}
      type={type ?? "button"}
      aria-label={props["aria-label"] ?? "Close"}
      data-nexus-toast-close
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) ctx.close();
      }}
      {...props}
    />
  );
});

export const ToastTitlePrimitive = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { asChild?: boolean }
>(function ToastTitlePrimitive({ asChild: _asChild, ...props }, ref) {
  const ctx = useToastContext("ToastTitle");
  return <div ref={ref} id={ctx.titleId} {...props} />;
});

export const ToastDescriptionPrimitive = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { asChild?: boolean }
>(function ToastDescriptionPrimitive({ asChild: _asChild, ...props }, ref) {
  const ctx = useToastContext("ToastDescription");
  return <div ref={ref} id={ctx.descriptionId} {...props} />;
});
