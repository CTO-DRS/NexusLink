"use client";

// NexusLink owned scroll area (§54): native scrolling viewport with
// the native bar hidden and an owned draggable thumb overlay.
// Thumb geometry is pure core logic; offset is logical
// (insetInlineStart), so the bar sits at inline-end in RTL too.

import * as React from "react";

import { scrollOffsetFromThumb, scrollThumbGeometry } from "./nexus-core";

type Orientation = "vertical" | "horizontal";

interface ScrollAreaContextValue {
  viewportRef: React.RefObject<HTMLDivElement | null>;
  type: "auto" | "always" | "scroll" | "hover";
  scrollHideDelay: number;
  dir?: "ltr" | "rtl";
  hovering: boolean;
  scrolling: boolean;
  metrics: Record<Orientation, { viewport: number; content: number; offset: number }>;
}

const ScrollAreaContext = React.createContext<ScrollAreaContextValue | null>(
  null,
);

function useScrollAreaContext(part: string) {
  const ctx = React.useContext(ScrollAreaContext);
  if (!ctx) throw new Error(`${part} must be used within ScrollArea`);
  return ctx;
}

export interface ScrollAreaRootProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "dir"
> {
  type?: "auto" | "always" | "scroll" | "hover";
  scrollHideDelay?: number;
  dir?: "ltr" | "rtl";
  asChild?: boolean;
}

export function ScrollAreaRoot({
  type = "hover",
  scrollHideDelay = 600,
  dir,
  asChild: _asChild,
  children,
  onMouseEnter,
  onMouseLeave,
  style,
  ...props
}: ScrollAreaRootProps) {
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const [hovering, setHovering] = React.useState(false);
  const [scrolling, setScrolling] = React.useState(false);
  const [metrics, setMetrics] = React.useState<
    ScrollAreaContextValue["metrics"]
  >({
    vertical: { viewport: 0, content: 0, offset: 0 },
    horizontal: { viewport: 0, content: 0, offset: 0 },
  });
  const hideTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const measure = React.useCallback(() => {
    const node = viewportRef.current;
    if (!node) return;
    setMetrics({
      vertical: {
        viewport: node.clientHeight,
        content: node.scrollHeight,
        offset: node.scrollTop,
      },
      horizontal: {
        viewport: node.clientWidth,
        content: node.scrollWidth,
        offset: node.scrollLeft,
      },
    });
  }, []);

  React.useLayoutEffect(() => {
    measure();
    const node = viewportRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, [measure, children]);

  const onScroll = React.useCallback(() => {
    measure();
    setScrolling(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setScrolling(false), scrollHideDelay);
  }, [measure, scrollHideDelay]);

  const ctx = React.useMemo(
    () => ({
      viewportRef,
      type,
      scrollHideDelay,
      dir,
      hovering,
      scrolling,
      metrics,
    }),
    [type, scrollHideDelay, dir, hovering, scrolling, metrics],
  );

  // The viewport is the scroller; the root keeps the caller's size
  // classes (h-*, max-h-*, flex-1) exactly as before.
  const [viewport, ...rest] = React.Children.toArray(children);
  return (
    <ScrollAreaContext.Provider value={ctx}>
      <div
        dir={dir}
        data-orientation="vertical"
        style={{ position: "relative", ...style }}
        onMouseEnter={(event) => {
          onMouseEnter?.(event);
          setHovering(true);
        }}
        onMouseLeave={(event) => {
          onMouseLeave?.(event);
          setHovering(false);
        }}
        {...props}
      >
        {React.isValidElement(viewport)
          ? React.cloneElement(
              viewport as React.ReactElement<Record<string, unknown>>,
              {
                ref: viewportRef,
                onScroll,
                tabIndex: 0,
                style: {
                  overflow: "auto",
                  maxHeight: "inherit",
                  scrollbarWidth: "none",
                  ...((viewport.props as { style?: React.CSSProperties })
                    .style ?? {}),
                },
              },
            )
          : viewport}
        {rest}
      </div>
    </ScrollAreaContext.Provider>
  );
}

export function ScrollAreaViewport({
  style,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`${className ?? ""} [&::-webkit-scrollbar]:hidden`}
      style={style}
      {...props}
    />
  );
}

export interface ScrollAreaScrollbarProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onDrag"
> {
  orientation?: Orientation;
  forceMount?: true;
  asChild?: boolean;
  thumbClassName?: string;
  thumbSlot?: string;
}

export function ScrollAreaScrollbar({
  orientation = "vertical",
  forceMount,
  asChild: _asChild,
  thumbClassName,
  thumbSlot,
  className,
  style,
  children: _children,
  ...props
}: ScrollAreaScrollbarProps) {
  const ctx = useScrollAreaContext("ScrollBar");
  const m = ctx.metrics[orientation];
  const thumb = scrollThumbGeometry(m.viewport, m.content, m.offset);
  const visible =
    forceMount ||
    (thumb.scrollable &&
      (ctx.type === "always" ||
        ctx.type === "auto" ||
        (ctx.type === "hover" && (ctx.hovering || ctx.scrolling)) ||
        (ctx.type === "scroll" && ctx.scrolling)));
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const dragRef = React.useRef(false);
  const { viewportRef } = ctx;

  const scrollToPointer = React.useCallback(
    (clientX: number, clientY: number) => {
      const track = trackRef.current;
      const viewport = viewportRef.current;
      if (!track || !viewport) return;
      const rect = track.getBoundingClientRect();
      const ratio =
        orientation === "vertical"
          ? (clientY - rect.top) / rect.height
          : ctx.dir === "rtl" ||
              getComputedStyle(track).direction === "rtl"
            ? (rect.right - clientX) / rect.width
            : (clientX - rect.left) / rect.width;
      const offset = scrollOffsetFromThumb(ratio, m.viewport, m.content);
      if (orientation === "vertical") viewport.scrollTop = offset;
      else {
        const rtl =
          ctx.dir === "rtl" || getComputedStyle(track).direction === "rtl";
        viewport.scrollLeft = rtl ? -offset : offset;
      }
    },
    [viewportRef, ctx.dir, orientation, m.viewport, m.content],
  );

  if (!visible) return null;
  const vertical = orientation === "vertical";
  return (
    <div
      ref={trackRef}
      data-state={ctx.scrolling ? "visible" : "hidden"}
      data-orientation={orientation}
      aria-hidden
      className={className}
      style={{
        position: "absolute",
        ...(vertical
          ? { top: 0, insetInlineEnd: 0, height: "100%" }
          : { bottom: 0, insetInlineStart: 0, width: "100%" }),
        ...style,
      }}
      onPointerDown={(event) => {
        dragRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        scrollToPointer(event.clientX, event.clientY);
      }}
      onPointerMove={(event) => {
        if (dragRef.current) scrollToPointer(event.clientX, event.clientY);
      }}
      onPointerUp={() => {
        dragRef.current = false;
      }}
      onPointerCancel={() => {
        dragRef.current = false;
      }}
      {...props}
    >
      <div
        data-slot={thumbSlot}
        data-state={ctx.scrolling ? "visible" : "hidden"}
        className={thumbClassName}
        style={
          vertical
            ? {
                position: "relative",
                height: `${thumb.sizeRatio * 100}%`,
                top: `${thumb.offsetRatio * 100}%`,
                width: "100%",
              }
            : {
                position: "relative",
                width: `${thumb.sizeRatio * 100}%`,
                insetInlineStart: `${thumb.offsetRatio * 100}%`,
                height: "100%",
              }
        }
      />
    </div>
  );
}

export function ScrollAreaCorner(
  props: React.HTMLAttributes<HTMLDivElement>,
) {
  return <div aria-hidden {...props} />;
}
