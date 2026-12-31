// NexusLink design-system core (§54): pure logic for the owned
// primitives. No UI library, no React import — unit-testable as-is.

export type CheckedState = boolean | "indeterminate";

/** Next checked state after activation. Indeterminate resolves to true. */
export function nextChecked(current: CheckedState): boolean {
  return current !== true;
}

export function checkedDataState(current: CheckedState): string {
  return current === "indeterminate"
    ? "indeterminate"
    : current
      ? "checked"
      : "unchecked";
}

export function ariaChecked(current: CheckedState): boolean | "mixed" {
  return current === "indeterminate" ? "mixed" : current;
}

/** Clamped completion percent; null value means indeterminate. */
export function progressPercent(
  value: number | null | undefined,
  max = 100,
): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const safeMax = Number.isFinite(max) && max > 0 ? max : 100;
  return Math.min(100, Math.max(0, (value / safeMax) * 100));
}

export function progressDataState(
  value: number | null | undefined,
  max = 100,
): "indeterminate" | "loading" | "complete" {
  const pct = progressPercent(value, max);
  if (pct == null) return "indeterminate";
  return pct >= 100 ? "complete" : "loading";
}

export interface SeparatorAttrs {
  role: "separator" | "none";
  "aria-orientation"?: "horizontal" | "vertical";
  "aria-hidden"?: true;
}

export function separatorAttrs(
  orientation: "horizontal" | "vertical",
  decorative: boolean,
): SeparatorAttrs {
  if (decorative) return { role: "none", "aria-hidden": true };
  return { role: "separator", "aria-orientation": orientation };
}

type Handler = (...args: never[]) => void;

/**
 * Merge Slot props onto the child element's props: child wins for plain
 * props, className concatenates, style shallow-merges, event handlers
 * chain child-first (Radix Slot semantics, owned implementation).
 */
export function mergeSlotProps(
  slotProps: Record<string, unknown>,
  childProps: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...slotProps, ...childProps };
  const slotClass = slotProps.className;
  const childClass = childProps.className;
  if (typeof slotClass === "string" || typeof childClass === "string") {
    merged.className = [slotClass, childClass]
      .filter((c): c is string => typeof c === "string" && c.length > 0)
      .join(" ");
  }
  if (slotProps.style || childProps.style) {
    merged.style = {
      ...(slotProps.style as object | undefined),
      ...(childProps.style as object | undefined),
    };
  }
  for (const key of Object.keys(slotProps)) {
    const slotHandler = slotProps[key];
    const childHandler = childProps[key];
    if (
      /^on[A-Z]/.test(key) &&
      typeof slotHandler === "function" &&
      typeof childHandler === "function"
    ) {
      merged[key] = (...args: never[]) => {
        (childHandler as Handler)(...args);
        (slotHandler as Handler)(...args);
      };
    }
  }
  return merged;
}

// --- Tabs keyboard model (WAI-ARIA tabs pattern, RTL-aware) ---

/**
 * Index a tab key press moves focus to, or null when the key is not a
 * tab-navigation key. Horizontal arrows follow reading direction:
 * in RTL ArrowLeft advances. Home/End jump to the ends.
 */
export function tabsNextIndex(
  current: number,
  count: number,
  key: string,
  dir: "ltr" | "rtl" = "ltr",
  orientation: "horizontal" | "vertical" = "horizontal",
  loop = true,
): number | null {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  let delta = 0;
  if (orientation === "vertical") {
    if (key === "ArrowDown") delta = 1;
    else if (key === "ArrowUp") delta = -1;
  } else if (key === "ArrowRight") {
    delta = dir === "rtl" ? -1 : 1;
  } else if (key === "ArrowLeft") {
    delta = dir === "rtl" ? 1 : -1;
  }
  if (delta === 0) return null;
  const next = current + delta;
  if (loop) return ((next % count) + count) % count;
  return Math.min(count - 1, Math.max(0, next));
}

// --- Slider value model ---

function sliderDecimals(step: number): number {
  const text = String(step);
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : text.length - dot - 1;
}

/** Clamp to [min,max] and snap to step, free of float dust. */
export function sliderSnap(
  value: number,
  min: number,
  max: number,
  step = 1,
): number {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const clamped = Math.min(max, Math.max(min, value));
  const snapped = min + Math.round((clamped - min) / safeStep) * safeStep;
  const bounded = Math.min(max, Math.max(min, snapped));
  return Number(bounded.toFixed(Math.max(sliderDecimals(safeStep), sliderDecimals(min))));
}

export function sliderPercent(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

/**
 * Value at a pointer ratio (0 at inline-start/bottom, 1 at the far
 * end). Inverted flips the axis; RTL is folded into the ratio by the
 * caller measuring from the inline-start edge.
 */
export function sliderValueFromRatio(
  ratio: number,
  min: number,
  max: number,
  step = 1,
  inverted = false,
): number {
  const r = Math.min(1, Math.max(0, ratio));
  const effective = inverted ? 1 - r : r;
  return sliderSnap(min + effective * (max - min), min, max, step);
}

/** Keyboard value for a thumb, or null for non-slider keys. */
export function sliderKeyboardValue(
  value: number,
  key: string,
  min: number,
  max: number,
  step = 1,
  dir: "ltr" | "rtl" = "ltr",
  orientation: "horizontal" | "vertical" = "horizontal",
): number | null {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  let delta: number | null = null;
  if (key === "Home") return sliderSnap(min, min, max, safeStep);
  if (key === "End") return sliderSnap(max, min, max, safeStep);
  else if (key === "PageUp") delta = safeStep * 10;
  else if (key === "PageDown") delta = -safeStep * 10;
  else if (key === "ArrowUp" || key === "ArrowRight") {
    delta =
      orientation === "horizontal" && key === "ArrowRight" && dir === "rtl"
        ? -safeStep
        : safeStep;
  } else if (key === "ArrowDown" || key === "ArrowLeft") {
    delta =
      orientation === "horizontal" && key === "ArrowLeft" && dir === "rtl"
        ? safeStep
        : -safeStep;
  }
  if (delta === null) return null;
  return sliderSnap(value + delta, min, max, safeStep);
}

// --- Tooltip placement ---

export type TooltipSide = "top" | "right" | "bottom" | "left";

export interface TooltipRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TooltipPlacement {
  x: number;
  y: number;
  side: TooltipSide;
}

const OPPOSITE: Record<TooltipSide, TooltipSide> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

/**
 * Fixed-position tooltip placement: preferred side, flipped when it
 * would leave the viewport and the opposite side fits, then clamped
 * inside collision padding. Align is logical for top/bottom in RTL.
 */
export function tooltipPlacement(
  trigger: TooltipRect,
  content: { width: number; height: number },
  side: TooltipSide = "top",
  sideOffset = 0,
  align: "start" | "center" | "end" = "center",
  viewport: { width: number; height: number },
  collisionPadding = 8,
  dir: "ltr" | "rtl" = "ltr",
): TooltipPlacement {
  const fits = (s: TooltipSide): boolean => {
    if (s === "top") return trigger.y - sideOffset - content.height >= collisionPadding;
    if (s === "bottom")
      return trigger.y + trigger.height + sideOffset + content.height <= viewport.height - collisionPadding;
    if (s === "left") return trigger.x - sideOffset - content.width >= collisionPadding;
    return trigger.x + trigger.width + sideOffset + content.width <= viewport.width - collisionPadding;
  };
  const chosen = fits(side) || !fits(OPPOSITE[side]) ? side : OPPOSITE[side];
  const logicalAlign =
    dir === "rtl" && (chosen === "top" || chosen === "bottom")
      ? align === "start"
        ? "end"
        : align === "end"
          ? "start"
          : align
      : align;
  let x = 0;
  let y = 0;
  if (chosen === "top" || chosen === "bottom") {
    y =
      chosen === "top"
        ? trigger.y - sideOffset - content.height
        : trigger.y + trigger.height + sideOffset;
    x =
      logicalAlign === "start"
        ? trigger.x
        : logicalAlign === "end"
          ? trigger.x + trigger.width - content.width
          : trigger.x + trigger.width / 2 - content.width / 2;
  } else {
    x =
      chosen === "left"
        ? trigger.x - sideOffset - content.width
        : trigger.x + trigger.width + sideOffset;
    y =
      align === "start"
        ? trigger.y
        : align === "end"
          ? trigger.y + trigger.height - content.height
          : trigger.y + trigger.height / 2 - content.height / 2;
  }
  const clamp = (v: number, size: number, limit: number) =>
    Math.min(Math.max(v, collisionPadding), Math.max(collisionPadding, limit - size - collisionPadding));
  return {
    x: clamp(x, content.width, viewport.width),
    y: clamp(y, content.height, viewport.height),
    side: chosen,
  };
}

// --- Dialog focus trap + dismissal model (WAI-ARIA dialog pattern) ---

/**
 * Index Tab moves focus to inside a modal dialog: wraps at both
 * ends, enters at the first (or last with Shift) when focus is
 * outside the list. -1 when there is nothing focusable.
 */
export function dialogTrapIndex(
  count: number,
  current: number,
  shiftKey = false,
): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return shiftKey ? count - 1 : 0;
  return shiftKey
    ? (current - 1 + count) % count
    : (current + 1) % count;
}

export type DialogDismissSource = "escape" | "outside" | "close";

/**
 * Whether a dismissal source closes the dialog by default. An
 * alert dialog never closes on outside interaction — the user must
 * choose an action — while Escape and explicit close still work.
 */
export function dialogDismisses(
  source: DialogDismissSource,
  alert: boolean,
): boolean {
  if (source === "outside") return !alert;
  return true;
}

/**
 * Index initial focus lands on: an alert dialog focuses its cancel
 * action (the safe choice), a plain dialog its first focusable.
 * -1 focuses the dialog container itself.
 */
export function dialogInitialFocusIndex(
  alert: boolean,
  cancelIndex: number,
  count: number,
): number {
  if (count <= 0) return -1;
  if (alert && cancelIndex >= 0 && cancelIndex < count) return cancelIndex;
  return 0;
}

// --- Menu / listbox keyboard model (WAI-ARIA menu + select) ---

/**
 * Index an arrow/Home/End/Page key moves focus to in a menu or
 * listbox, wrapping and skipping disabled entries. Page keys jump
 * ten entries. Null when the key is not a navigation key or every
 * entry is disabled.
 */
export function menuNextIndex(
  current: number,
  disabled: boolean[],
  key: string,
): number | null {
  const count = disabled.length;
  if (count === 0 || disabled.every(Boolean)) return null;
  const enabled = (i: number) => !disabled[((i % count) + count) % count];
  const scan = (from: number, step: number): number => {
    let i = from;
    for (let n = 0; n < count; n++) {
      i += step;
      const wrapped = ((i % count) + count) % count;
      if (enabled(wrapped)) return wrapped;
    }
    return current;
  };
  if (key === "Home") return scan(-1, 1);
  if (key === "End") return scan(count, -1);
  if (key === "ArrowDown") return scan(current, 1);
  if (key === "ArrowUp") return scan(current, -1);
  if (key === "PageDown" || key === "PageUp") {
    const step = key === "PageDown" ? 1 : -1;
    let i = current;
    for (let n = 0; n < 10; n++) i = scan(i, step);
    return i;
  }
  return null;
}

/**
 * Typeahead: index of the next enabled entry whose label starts
 * with the buffer (case-insensitive), searching after `current`
 * and wrapping. A buffer of one repeated character cycles through
 * entries starting with that character. -1 when nothing matches.
 */
export function menuTypeaheadIndex(
  labels: string[],
  disabled: boolean[],
  buffer: string,
  current: number,
): number {
  const count = labels.length;
  if (count === 0 || buffer.length === 0) return -1;
  const needle = buffer.toLocaleLowerCase();
  const repeated =
    needle.length > 1 && [...needle].every((c) => c === needle[0]);
  const search = repeated ? needle[0] : needle;
  const start = repeated || needle.length === 1 ? current + 1 : current;
  for (let n = 0; n < count; n++) {
    const i = (((start + n) % count) + count) % count;
    if (disabled[i]) continue;
    if (labels[i].trim().toLocaleLowerCase().startsWith(search)) return i;
  }
  return -1;
}

/** Physical side a submenu opens on: inline-end of its trigger. */
export function submenuSide(dir: "ltr" | "rtl"): "left" | "right" {
  return dir === "rtl" ? "left" : "right";
}

/**
 * Anchored overlay placement (popover, menu, select): same
 * flip-and-clamp model as the tooltip, with logical align in RTL.
 * `avoidCollisions=false` keeps the preferred side, still clamped.
 */
export function overlayPlacement(
  trigger: TooltipRect,
  content: { width: number; height: number },
  side: TooltipSide = "bottom",
  sideOffset = 0,
  align: "start" | "center" | "end" = "center",
  viewport: { width: number; height: number },
  collisionPadding = 8,
  dir: "ltr" | "rtl" = "ltr",
  avoidCollisions = true,
): TooltipPlacement {
  if (avoidCollisions) {
    return tooltipPlacement(
      trigger,
      content,
      side,
      sideOffset,
      align,
      viewport,
      collisionPadding,
      dir,
    );
  }
  // Force the preferred side by giving the flip test a viewport
  // large enough that the preferred side always fits, then clamp
  // against the real viewport.
  const placed = tooltipPlacement(
    trigger,
    content,
    side,
    sideOffset,
    align,
    { width: Number.MAX_SAFE_INTEGER, height: Number.MAX_SAFE_INTEGER },
    collisionPadding,
    dir,
  );
  const clamp = (v: number, size: number, limit: number) =>
    Math.min(
      Math.max(v, collisionPadding),
      Math.max(collisionPadding, limit - size - collisionPadding),
    );
  return {
    x: clamp(placed.x, content.width, viewport.width),
    y: clamp(placed.y, content.height, viewport.height),
    side,
  };
}

// --- Disclosure model (accordion + collapsible, WAI-ARIA) ---

/** Next accordion value after toggling an item. */
export function accordionNextValue(
  current: string | string[],
  item: string,
  type: "single" | "multiple",
  collapsible = false,
): string | string[] {
  if (type === "multiple") {
    const list = Array.isArray(current) ? current : current ? [current] : [];
    return list.includes(item)
      ? list.filter((v) => v !== item)
      : [...list, item];
  }
  const open = Array.isArray(current) ? current[0] ?? "" : current;
  if (open === item) return collapsible ? "" : item;
  return item;
}

export function accordionIsOpen(
  current: string | string[],
  item: string,
): boolean {
  return Array.isArray(current) ? current.includes(item) : current === item;
}

/**
 * Index an accordion header key moves focus to (optional WAI-ARIA
 * header navigation): Down/Up step without wrapping, Home/End jump.
 * Null for other keys.
 */
export function accordionKeyboardIndex(
  current: number,
  count: number,
  key: string,
): number | null {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return Math.min(count - 1, current + 1);
  if (key === "ArrowUp") return Math.max(0, current - 1);
  return null;
}

// --- Scroll-area geometry ---

export interface ScrollThumb {
  /** Thumb length as a ratio of the track (0..1). */
  sizeRatio: number;
  /** Thumb offset from inline-start/top as a ratio of the track. */
  offsetRatio: number;
  /** False when content fits the viewport: no scrollbar needed. */
  scrollable: boolean;
}

/**
 * Custom scrollbar thumb geometry. Ratios are logical: offset is
 * measured from the inline-start edge, so RTL placement is the
 * caller's insetInlineStart. A minimum thumb keeps it grabbable.
 */
export function scrollThumbGeometry(
  viewportSize: number,
  contentSize: number,
  scrollOffset: number,
  minThumbRatio = 0.08,
): ScrollThumb {
  if (!(viewportSize > 0) || !(contentSize > viewportSize)) {
    return { sizeRatio: 1, offsetRatio: 0, scrollable: false };
  }
  const sizeRatio = Math.min(
    1,
    Math.max(minThumbRatio, viewportSize / contentSize),
  );
  const maxScroll = contentSize - viewportSize;
  const progress = Math.min(1, Math.max(0, Math.abs(scrollOffset) / maxScroll));
  return {
    sizeRatio,
    offsetRatio: progress * (1 - sizeRatio),
    scrollable: true,
  };
}

/** Scroll offset for a thumb dragged to a track ratio (0..1). */
export function scrollOffsetFromThumb(
  trackRatio: number,
  viewportSize: number,
  contentSize: number,
  minThumbRatio = 0.08,
): number {
  const thumb = scrollThumbGeometry(
    viewportSize,
    contentSize,
    0,
    minThumbRatio,
  );
  if (!thumb.scrollable) return 0;
  const travel = 1 - thumb.sizeRatio;
  const progress =
    travel > 0
      ? Math.min(1, Math.max(0, (trackRatio - thumb.sizeRatio / 2) / travel))
      : 0;
  return progress * (contentSize - viewportSize);
}

// --- Toast model ---

export type ToastSwipeDirection = "right" | "left" | "up" | "down";

/**
 * Whether a swipe delta dismisses: past threshold along the swipe
 * direction. Logical directions: "right" is inline-end in LTR and
 * inline-start in RTL, so the physical sign flips with dir.
 */
export function toastSwipeDismisses(
  deltaX: number,
  deltaY: number,
  direction: ToastSwipeDirection = "right",
  threshold = 50,
  dir: "ltr" | "rtl" = "ltr",
): boolean {
  const inline = dir === "rtl" ? -deltaX : deltaX;
  if (direction === "right") return inline >= threshold;
  if (direction === "left") return inline <= -threshold;
  if (direction === "down") return deltaY >= threshold;
  return deltaY <= -threshold;
}

/** Remaining auto-dismiss time; Infinity duration never dismisses. */
export function toastRemainingMs(
  duration: number,
  elapsedMs: number,
): number {
  if (!Number.isFinite(duration)) return Number.POSITIVE_INFINITY;
  return Math.max(0, duration - Math.max(0, elapsedMs));
}

/** Live-region semantics: background toasts announce politely. */
export function toastLiveAttrs(type: "foreground" | "background"): {
  role: "alert" | "status";
  "aria-live": "assertive" | "polite";
} {
  return type === "background"
    ? { role: "status", "aria-live": "polite" }
    : { role: "alert", "aria-live": "assertive" };
}

// --- Command palette search (Arabic-aware) ---

/**
 * Search normalization: strips Arabic diacritics and tatweel, folds
 * ة/ه, ى/ي, hamza forms and Arabic-Indic digits, lowercases Latin.
 * «الإعدادات» and «الاعدادات» normalize alike.
 */
export function normalizeSearchText(text: string): string {
  return text
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Command match score: 0 = hidden. Exact > prefix > word prefix >
 * substring > all query tokens present (any order) > subsequence.
 * Empty query matches everything at 1. Keywords join the haystack.
 */
export function commandScore(
  query: string,
  value: string,
  keywords: string[] = [],
): number {
  const q = normalizeSearchText(query);
  if (!q) return 1;
  const hay = normalizeSearchText([value, ...keywords].join(" "));
  if (!hay) return 0;
  if (hay === q) return 1;
  if (hay.startsWith(q)) return 0.95;
  if (hay.split(" ").some((w) => w.startsWith(q))) return 0.9;
  if (hay.includes(q)) return 0.8;
  const tokens = q.split(" ");
  if (tokens.length > 1 && tokens.every((t) => hay.includes(t))) return 0.7;
  let i = 0;
  for (const ch of hay) if (ch === q[i]) i++;
  return i === q.length ? 0.4 : 0;
}

/** Next selectable command index; wraps only when loop is on. */
export function commandNextIndex(
  current: number,
  count: number,
  delta: number,
  loop = true,
): number {
  if (count <= 0) return -1;
  if (current < 0) return delta >= 0 ? 0 : count - 1;
  const next = current + delta;
  if (loop) return ((next % count) + count) % count;
  return Math.min(count - 1, Math.max(0, next));
}

// --- Sonner-style toast queue ---

export type NexusToastType =
  | "default"
  | "success"
  | "error"
  | "info"
  | "warning"
  | "loading";

export interface NexusToastItem {
  id: string | number;
  type: NexusToastType;
  title?: unknown;
  description?: unknown;
  duration?: number;
  [key: string]: unknown;
}

/** Default lifetimes: loading stays until replaced or dismissed. */
export function toastDurationFor(
  type: NexusToastType,
  duration?: number,
): number {
  if (duration !== undefined) return duration;
  return type === "loading" ? Number.POSITIVE_INFINITY : 4000;
}

/**
 * Insert or replace by id (same id updates in place, keeping its
 * slot), newest last, capped at max visible by dropping oldest.
 */
export function upsertToast<T extends NexusToastItem>(
  list: T[],
  item: T,
  max = 3,
): T[] {
  const at = list.findIndex((t) => t.id === item.id);
  const next =
    at >= 0
      ? list.map((t, i) => (i === at ? { ...t, ...item } : t))
      : [...list, item];
  return next.length > max ? next.slice(next.length - max) : next;
}

export function dismissToast<T extends NexusToastItem>(
  list: T[],
  id?: string | number,
): T[] {
  return id === undefined ? [] : list.filter((t) => t.id !== id);
}
