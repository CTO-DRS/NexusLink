"use client";

// Owned toast surface (§54) replacing sonner: same call shape
// toast.success(title, { description, id, duration, action }),
// stacked at the chosen position, swipe/hover/Escape behaviour,
// assertive for errors, polite otherwise.
import * as React from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2Icon,
  InfoIcon,
  LoaderCircleIcon,
  OctagonXIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import {
  dismissToast,
  toastDurationFor,
  toastSwipeDismisses,
  upsertToast,
  type NexusToastType,
} from "./nexus-core";

export interface NexusToastOptions {
  id?: string | number;
  description?: React.ReactNode;
  duration?: number;
  icon?: React.ReactNode;
  action?: { label: React.ReactNode; onClick: () => void };
  cancel?: { label: React.ReactNode; onClick?: () => void };
  onDismiss?: (toast: NexusToast) => void;
  onAutoClose?: (toast: NexusToast) => void;
  closeButton?: boolean;
  className?: string;
  position?: ToastPosition;
}

export interface NexusToast extends NexusToastOptions {
  id: string | number;
  type: NexusToastType;
  title?: React.ReactNode;
  createdAt: number;
}

export type ToastPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

let counter = 0;
let toasts: NexusToast[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function push(
  type: NexusToastType,
  title: React.ReactNode,
  options: NexusToastOptions = {},
): string | number {
  const id = options.id ?? ++counter;
  const item: NexusToast = {
    ...options,
    id,
    type,
    title,
    duration: toastDurationFor(type, options.duration),
    createdAt: Date.now(),
  };
  toasts = upsertToast(toasts, item, 3);
  emit();
  return id;
}

function dismiss(id?: string | number) {
  const gone = id === undefined ? toasts : toasts.filter((t) => t.id === id);
  toasts = dismissToast(toasts, id);
  for (const t of gone) t.onDismiss?.(t);
  emit();
}

export const toast = Object.assign(
  (title: React.ReactNode, options?: NexusToastOptions) =>
    push("default", title, options),
  {
    success: (title: React.ReactNode, options?: NexusToastOptions) =>
      push("success", title, options),
    error: (title: React.ReactNode, options?: NexusToastOptions) =>
      push("error", title, options),
    info: (title: React.ReactNode, options?: NexusToastOptions) =>
      push("info", title, options),
    warning: (title: React.ReactNode, options?: NexusToastOptions) =>
      push("warning", title, options),
    loading: (title: React.ReactNode, options?: NexusToastOptions) =>
      push("loading", title, options),
    message: (title: React.ReactNode, options?: NexusToastOptions) =>
      push("default", title, options),
    dismiss,
    promise<T>(
      promise: Promise<T>,
      options: {
        loading: React.ReactNode;
        success: React.ReactNode | ((data: T) => React.ReactNode);
        error: React.ReactNode | ((err: unknown) => React.ReactNode);
      } & NexusToastOptions,
    ): Promise<T> {
      const id = push("loading", options.loading, options);
      promise.then(
        (data) =>
          push(
            "success",
            typeof options.success === "function"
              ? options.success(data)
              : options.success,
            { ...options, id },
          ),
        (err) =>
          push(
            "error",
            typeof options.error === "function"
              ? options.error(err)
              : options.error,
            { ...options, id },
          ),
      );
      return promise;
    },
  },
);

const ICONS: Partial<Record<NexusToastType, React.ReactNode>> = {
  success: <CheckCircle2Icon className="size-4 text-emerald-500" />,
  error: <OctagonXIcon className="size-4 text-red-500" />,
  info: <InfoIcon className="size-4 text-sky-500" />,
  warning: <TriangleAlertIcon className="size-4 text-amber-500" />,
  loading: <LoaderCircleIcon className="size-4 animate-spin" />,
};

const POSITION_CLASS: Record<ToastPosition, string> = {
  "top-left": "top-4 left-4 items-start",
  "top-center": "top-4 left-1/2 -translate-x-1/2 items-center",
  "top-right": "top-4 right-4 items-end",
  "bottom-left": "bottom-4 left-4 items-start",
  "bottom-center": "bottom-4 left-1/2 -translate-x-1/2 items-center",
  "bottom-right": "bottom-4 right-4 items-end",
};

export interface ToasterProps {
  theme?: "light" | "dark" | "system";
  position?: ToastPosition;
  richColors?: boolean;
  closeButton?: boolean;
  duration?: number;
  visibleToasts?: number;
  className?: string;
  style?: React.CSSProperties;
  dir?: "ltr" | "rtl" | "auto";
}

function ToastCard({
  item,
  richColors,
  closeButton,
}: {
  item: NexusToast;
  richColors?: boolean;
  closeButton?: boolean;
}) {
  const [paused, setPaused] = React.useState(false);
  const [dragX, setDragX] = React.useState(0);
  const startRef = React.useRef<{ x: number; y: number } | null>(null);
  const remainingRef = React.useRef(item.duration ?? 4000);
  const [mountedAt] = React.useState(() => Date.now()); // مهيئ كسول: نقي في الرندر
  const startedRef = React.useRef(mountedAt);

  React.useEffect(() => {
    remainingRef.current = item.duration ?? 4000;
    startedRef.current = Date.now();
  }, [item]);

  React.useEffect(() => {
    if (paused || !Number.isFinite(remainingRef.current)) return;
    startedRef.current = Date.now();
    const timer = setTimeout(() => {
      item.onAutoClose?.(item);
      dismiss(item.id);
    }, remainingRef.current);
    return () => {
      clearTimeout(timer);
      remainingRef.current = Math.max(
        0,
        remainingRef.current - (Date.now() - startedRef.current),
      );
    };
  }, [paused, item]);

  const dir =
    typeof document !== "undefined" && document.dir === "rtl"
      ? "rtl"
      : "ltr";
  const rich =
    richColors &&
    {
      success: "border-emerald-500/40 bg-emerald-500/10",
      error: "border-red-500/40 bg-red-500/10",
      info: "border-sky-500/40 bg-sky-500/10",
      warning: "border-amber-500/40 bg-amber-500/10",
    }[item.type as string];

  return (
    <li
      role={item.type === "error" ? "alert" : "status"}
      aria-live={item.type === "error" ? "assertive" : "polite"}
      data-type={item.type}
      className={`bg-popover text-popover-foreground pointer-events-auto flex w-[356px] max-w-[calc(100vw-2rem)] items-start gap-2 rounded-lg border p-4 shadow-lg ${rich || ""} ${item.className ?? ""}`}
      style={{
        transform: dragX ? `translateX(${dragX}px)` : undefined,
        opacity: dragX ? Math.max(0.3, 1 - Math.abs(dragX) / 160) : undefined,
      }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onPointerDown={(e) => {
        startRef.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        if (startRef.current) setDragX(e.clientX - startRef.current.x);
      }}
      onPointerUp={(e) => {
        const start = startRef.current;
        startRef.current = null;
        setDragX(0);
        if (
          start &&
          toastSwipeDismisses(
            e.clientX - start.x,
            e.clientY - start.y,
            "right",
            60,
            dir,
          )
        )
          dismiss(item.id);
        else if (start && Math.abs(e.clientX - start.x) >= 60)
          dismiss(item.id);
      }}
    >
      {item.icon ?? ICONS[item.type]}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{item.title}</div>
        {item.description ? (
          <div className="text-muted-foreground text-sm">
            {item.description}
          </div>
        ) : null}
        {item.action || item.cancel ? (
          <div className="mt-2 flex gap-2">
            {item.action ? (
              <button
                type="button"
                className="bg-primary text-primary-foreground rounded-md px-2.5 py-1 text-xs font-medium"
                onClick={() => {
                  item.action?.onClick();
                  dismiss(item.id);
                }}
              >
                {item.action.label}
              </button>
            ) : null}
            {item.cancel ? (
              <button
                type="button"
                className="bg-muted rounded-md px-2.5 py-1 text-xs font-medium"
                onClick={() => {
                  item.cancel?.onClick?.();
                  dismiss(item.id);
                }}
              >
                {item.cancel.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {closeButton || item.closeButton ? (
        <button
          type="button"
          aria-label="إغلاق"
          className="text-muted-foreground shrink-0 rounded-md p-0.5"
          onClick={() => dismiss(item.id)}
        >
          <XIcon className="size-4" />
        </button>
      ) : null}
    </li>
  );
}

export function ToasterPrimitive({
  position = "bottom-right",
  richColors,
  closeButton,
  className,
  style,
  dir,
}: ToasterProps) {
  const [, force] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    listeners.add(force);
    return () => {
      listeners.delete(force);
    };
  }, []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && toasts.length)
        dismiss(toasts[toasts.length - 1].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (typeof document === "undefined" || !toasts.length) return null;
  const top = position.startsWith("top");
  const ordered = top ? [...toasts].reverse() : toasts;
  return createPortal(
    <ol
      dir={dir === "auto" ? undefined : dir}
      aria-label="الإشعارات"
      className={`pointer-events-none fixed z-[100] flex flex-col gap-2 ${POSITION_CLASS[position]} ${className ?? ""}`}
      style={style}
    >
      {ordered.map((item) => (
        <ToastCard
          key={String(item.id)}
          item={item}
          richColors={richColors}
          closeButton={closeButton}
        />
      ))}
    </ol>,
    document.body,
  );
}
