"use client";

// NexusLink owned Select (§54): combobox trigger + listbox portal,
// arrow/Home/End/Page navigation, typeahead (open and closed),
// selected label shown while closed via an item registry fed by a
// hidden render of the items, hidden native select for forms.

import * as React from "react";
import { createPortal } from "react-dom";

import {
  menuNextIndex,
  menuTypeaheadIndex,
} from "./nexus-core";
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

interface SelectContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  value: string | undefined;
  selectValue: (value: string) => void;
  disabled: boolean;
  contentId: string;
  triggerRef: React.RefObject<HTMLElement | null>;
  labels: Record<string, string>;
  registerItem: (value: string, label: string) => void;
  unregisterItem: (value: string, label: string) => void;
  /** Scroll state shared with the scroll buttons. */
  scrollState: { up: boolean; down: boolean };
  setScrollState: (state: { up: boolean; down: boolean }) => void;
  viewportRef: React.RefObject<HTMLDivElement | null>;
}

const SelectContext = React.createContext<SelectContextValue | null>(null);

function useSelect(part: string): SelectContextValue {
  const ctx = React.useContext(SelectContext);
  if (!ctx) throw new Error(`${part} must be used within Select`);
  return ctx;
}

const GroupContext = React.createContext<{ labelId?: string }>({});

export interface SelectRootProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  required?: boolean;
  name?: string;
  dir?: "ltr" | "rtl";
  children?: React.ReactNode;
  [key: `data-${string}`]: string | undefined;
}

export function SelectRootPrimitive({
  value: controlledValue,
  defaultValue,
  onValueChange,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  disabled = false,
  required = false,
  name,
  children,
}: SelectRootProps) {
  const [value, setValue] = useControllable<string | undefined>(
    controlledValue,
    defaultValue,
    (next) => {
      if (next !== undefined) onValueChange?.(next);
    },
  );
  const [open, setOpen] = useControllable(
    controlledOpen,
    defaultOpen,
    onOpenChange,
  );
  const [labels, setLabels] = React.useState<Record<string, string>>({});
  const [scrollState, setScrollState] = React.useState({
    up: false,
    down: false,
  });
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const contentId = useId("nexus-select");

  // Ref-counted: the hidden closed render and the open portal
  // render register the same items during the transition.
  const registryCounts = React.useRef<Record<string, number>>({});
  const registerItem = React.useCallback((itemValue: string, label: string) => {
    const key = `${itemValue}\0${label}`;
    registryCounts.current[key] = (registryCounts.current[key] ?? 0) + 1;
    setLabels((prev) =>
      prev[itemValue] === label ? prev : { ...prev, [itemValue]: label },
    );
  }, []);
  const unregisterItem = React.useCallback(
    (itemValue: string, label: string) => {
      const key = `${itemValue}\0${label}`;
      registryCounts.current[key] = (registryCounts.current[key] ?? 1) - 1;
      if (registryCounts.current[key] > 0) return;
      setLabels((prev) => {
        if (prev[itemValue] !== label) return prev;
        const next = { ...prev };
        delete next[itemValue];
        return next;
      });
    },
    [],
  );
  const selectValue = React.useCallback(
    (next: string) => setValue(next),
    [setValue],
  );

  const ctx = React.useMemo<SelectContextValue>(
    () => ({
      open,
      setOpen,
      value,
      selectValue,
      disabled,
      contentId,
      triggerRef,
      labels,
      registerItem,
      unregisterItem,
      scrollState,
      setScrollState,
      viewportRef,
    }),
    [
      open,
      setOpen,
      value,
      selectValue,
      disabled,
      contentId,
      labels,
      registerItem,
      unregisterItem,
      scrollState,
    ],
  );

  return (
    <SelectContext.Provider value={ctx}>
      {children}
      {name ? (
        <select
          aria-hidden
          tabIndex={-1}
          name={name}
          required={required}
          disabled={disabled}
          value={value ?? ""}
          onChange={(event) => selectValue(event.target.value)}
          style={{
            position: "absolute",
            width: 1,
            height: 1,
            opacity: 0,
            pointerEvents: "none",
          }}
        >
          <option value="" />
          {Object.entries(labels).map(([optionValue, label]) => (
            <option key={optionValue} value={optionValue}>
              {label}
            </option>
          ))}
        </select>
      ) : null}
    </SelectContext.Provider>
  );
}

export interface SelectValueProps extends React.HTMLAttributes<HTMLSpanElement> {
  placeholder?: React.ReactNode;
  ref?: React.Ref<HTMLSpanElement>;
}

export function SelectValuePrimitive({
  placeholder,
  children,
  ref,
  ...props
}: SelectValueProps) {
  const ctx = useSelect("SelectValue");
  const label =
    ctx.value !== undefined ? ctx.labels[ctx.value] : undefined;
  return (
    <span ref={ref} {...props}>
      {children ?? label ?? placeholder}
    </span>
  );
}

export interface SelectTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  ref?: React.Ref<HTMLElement>;
}

export function SelectTriggerPrimitive({
  asChild,
  disabled,
  onClick,
  onKeyDown,
  onPointerDown,
  ref,
  children,
  ...props
}: SelectTriggerProps) {
  const ctx = useSelect("SelectTrigger");
  const isDisabled = disabled ?? ctx.disabled;
  const typeahead = React.useRef({ buffer: "", at: 0 });
  const hasValue =
    ctx.value !== undefined && ctx.labels[ctx.value] !== undefined;

  const { triggerRef } = ctx;
  const mergedTriggerRef = useMergedRef(triggerRef, ref);
  const triggerProps = {
    ...props,
    ref: mergedTriggerRef,
    type: "button" as const,
    role: "combobox" as const,
    "aria-haspopup": "listbox" as const,
    "aria-expanded": ctx.open,
    "aria-controls": ctx.contentId,
    "aria-autocomplete": "none" as const,
    disabled: isDisabled,
    "data-state": ctx.open ? "open" : "closed",
    "data-placeholder": hasValue ? undefined : "",
    "data-disabled": isDisabled ? "" : undefined,
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      onPointerDown?.(event);
      if (event.button === 0 && !event.defaultPrevented && !isDisabled) {
        ctx.setOpen(!ctx.open);
      }
    },
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      if (event.detail === 0 && !event.defaultPrevented && !isDisabled) {
        ctx.setOpen(!ctx.open);
      }
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented || isDisabled) return;
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
        ctx.setOpen(true);
        return;
      }
      // Closed typeahead changes the value, like a native select.
      if (
        !ctx.open &&
        event.key.length === 1 &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        const now = Date.now();
        const state = typeahead.current;
        state.buffer =
          now - state.at > 1000 ? event.key : state.buffer + event.key;
        state.at = now;
        const entries = Object.entries(ctx.labels);
        const current = entries.findIndex(([v]) => v === ctx.value);
        const index = menuTypeaheadIndex(
          entries.map(([, label]) => label),
          entries.map(() => false),
          state.buffer,
          current,
        );
        if (index >= 0) ctx.selectValue(entries[index][0]);
      }
    },
  };
  if (asChild) return <Slot {...triggerProps}>{children}</Slot>;
  return <button {...triggerProps}>{children}</button>;
}

export function SelectIconPrimitive({
  asChild,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  asChild?: boolean;
  ref?: React.Ref<HTMLElement>;
}) {
  if (asChild) return <Slot {...props}>{children}</Slot>;
  return (
    <span aria-hidden {...props}>
      {children}
    </span>
  );
}

export function SelectPortalPrimitive({
  children,
}: {
  children?: React.ReactNode;
  container?: HTMLElement | null;
  [key: `data-${string}`]: string | undefined;
}) {
  return <>{children}</>;
}

export interface SelectContentProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "dir" | "onSelect"
> {
  position?: "item-aligned" | "popper";
  side?: OverlaySide;
  sideOffset?: number;
  align?: OverlayAlign;
  alignOffset?: number;
  avoidCollisions?: boolean;
  collisionPadding?: number;
  forceMount?: boolean;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onPointerDownOutside?: (event: PointerEvent) => void;
  onFocusOutside?: (event: FocusEvent) => void;
  onInteractOutside?: (event: PointerEvent | FocusEvent) => void;
  onCloseAutoFocus?: (event: Event) => void;
  ref?: React.Ref<HTMLDivElement>;
}

function selectOptions(content: HTMLElement): HTMLElement[] {
  return [
    ...content.querySelectorAll<HTMLElement>("[data-nexus-select-item]"),
  ];
}

export function SelectContentPrimitive({
  position: _position = "popper",
  side = "bottom",
  sideOffset = 4,
  align = "start",
  alignOffset = 0,
  avoidCollisions = true,
  collisionPadding = 8,
  forceMount = false,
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
}: SelectContentProps) {
  const ctx = useSelect("SelectContent");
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
  useScrollLock(ctx.open);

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
    insideSelector: `[data-nexus-select-root="${ctx.contentId}"]`,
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

  const updateScrollState = React.useCallback(() => {
    const viewport = ctx.viewportRef.current;
    if (!viewport) return;
    const up = viewport.scrollTop > 0;
    const down =
      viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1;
    ctx.setScrollState(
      ctx.scrollState.up === up && ctx.scrollState.down === down
        ? ctx.scrollState
        : { up, down },
    );
  }, [ctx]);

  React.useEffect(() => {
    if (!ctx.open) return;
    const content = contentRef.current;
    if (!content) return;
    const options = selectOptions(content);
    const selected = options.find(
      (el) =>
        el.getAttribute("data-value") === ctx.value &&
        !el.hasAttribute("data-disabled"),
    );
    const firstEnabled = options.find(
      (el) => !el.hasAttribute("data-disabled"),
    );
    (selected ?? firstEnabled ?? content).focus();
    updateScrollState();
    // Focus once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.open]);

  // Closed: render items hidden so they register their labels and
  // the trigger can show the selected text, like Radix does.
  if (!ctx.open && !forceMount) {
    return (
      <div hidden aria-hidden style={{ display: "none" }}>
        {children}
      </div>
    );
  }
  if (typeof document === "undefined") return null;

  const trigger = ctx.triggerRef.current;
  const triggerWidth = trigger?.offsetWidth ?? 0;
  const triggerHeight = trigger?.offsetHeight ?? 0;
  const chosenSide = placement?.side ?? side;

  return createPortal(
    <div
      ref={mergeRefs(contentRef, ref)}
      role="listbox"
      id={ctx.contentId}
      aria-orientation="vertical"
      tabIndex={-1}
      data-nexus-select-root={ctx.contentId}
      data-side={chosenSide}
      data-align={align}
      data-state={ctx.open ? "open" : "closed"}
      dir={directionOf(trigger)}
      className={className}
      style={{
        ...overlayStyle(placement, style),
        minWidth: Math.max(triggerWidth, 128),
        ["--nexus-select-content-available-height" as string]:
          "calc(100vh - 16px)",
        ["--nexus-select-content-transform-origin" as string]:
          chosenSide === "bottom" ? "top center" : "bottom center",
        ["--nexus-select-trigger-width" as string]: `${triggerWidth}px`,
        ["--nexus-select-trigger-height" as string]: `${triggerHeight}px`,
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        const content = contentRef.current;
        if (!content) return;
        const options = selectOptions(content);
        const current = options.indexOf(
          document.activeElement as HTMLElement,
        );
        const disabledFlags = options.map((el) =>
          el.hasAttribute("data-disabled"),
        );
        const key = event.key;
        if (key === "Escape") {
          onEscapeKeyDown?.(event.nativeEvent);
          if (!event.defaultPrevented) {
            event.preventDefault();
            close(true);
          }
          return;
        }
        if (key === "Tab") {
          event.preventDefault();
          if (current >= 0) options[current].click();
          else close(true);
          return;
        }
        const next = menuNextIndex(current, disabledFlags, key);
        if (next !== null) {
          event.preventDefault();
          options[next]?.focus();
          return;
        }
        if ((key === "Enter" || key === " ") && current >= 0) {
          event.preventDefault();
          options[current].click();
          return;
        }
        if (
          key.length === 1 &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          key !== " "
        ) {
          const now = Date.now();
          const state = typeahead.current;
          state.buffer = now - state.at > 1000 ? key : state.buffer + key;
          state.at = now;
          const index = menuTypeaheadIndex(
            options.map(
              (el) => el.getAttribute("data-text-value") ?? el.textContent ?? "",
            ),
            disabledFlags,
            state.buffer,
            current,
          );
          if (index >= 0) options[index].focus();
        }
      }}
      {...props}
    >
      {children}
    </div>,
    document.body,
  );
}

export function SelectViewportPrimitive({
  className,
  style,
  children,
  onScroll,
  ref,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  ref?: React.Ref<HTMLDivElement>;
}) {
  const ctx = useSelect("SelectViewport");
  return (
    <div
      ref={mergeRefs(ctx.viewportRef, ref)}
      className={className}
      style={{ overflowY: "auto", maxHeight: "inherit", ...style }}
      onScroll={(event) => {
        onScroll?.(event);
        const viewport = event.currentTarget;
        const up = viewport.scrollTop > 0;
        const down =
          viewport.scrollTop + viewport.clientHeight <
          viewport.scrollHeight - 1;
        if (ctx.scrollState.up !== up || ctx.scrollState.down !== down) {
          ctx.setScrollState({ up, down });
        }
      }}
      {...props}
    >
      {children}
    </div>
  );
}

export function SelectGroupPrimitive({
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  ref?: React.Ref<HTMLDivElement>;
}) {
  const labelId = useId("nexus-select-group");
  return (
    <GroupContext.Provider value={{ labelId }}>
      <div role="group" aria-labelledby={labelId} {...props}>
        {children}
      </div>
    </GroupContext.Provider>
  );
}

export function SelectLabelPrimitive({
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  ref?: React.Ref<HTMLDivElement>;
}) {
  const group = React.useContext(GroupContext);
  return (
    <div id={group.labelId} {...props}>
      {children}
    </div>
  );
}

const ItemContext = React.createContext<{ selected: boolean }>({
  selected: false,
});

export interface SelectItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onSelect" | "dir"
> {
  value: string;
  disabled?: boolean;
  textValue?: string;
  ref?: React.Ref<HTMLDivElement>;
}

export function SelectItemPrimitive({
  value,
  disabled = false,
  textValue,
  onClick,
  onPointerMove,
  ref,
  children,
  ...props
}: SelectItemProps) {
  const ctx = useSelect("SelectItem");
  const itemRef = React.useRef<HTMLDivElement | null>(null);
  const selected = ctx.value === value;

  React.useEffect(() => {
    const label =
      textValue ?? itemRef.current?.textContent?.trim() ?? value;
    ctx.registerItem(value, label);
    return () => ctx.unregisterItem(value, label);
    // Register once per value/label; ctx identity changes often.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, textValue]);

  return (
    <ItemContext.Provider value={{ selected }}>
      <div
        ref={mergeRefs(itemRef, ref)}
        role="option"
        tabIndex={-1}
        aria-selected={selected}
        aria-disabled={disabled || undefined}
        data-nexus-select-item=""
        data-value={value}
        data-text-value={textValue}
        data-disabled={disabled ? "" : undefined}
        data-state={selected ? "checked" : "unchecked"}
        onClick={(event) => {
          if (disabled) return;
          onClick?.(event);
          if (event.defaultPrevented) return;
          ctx.selectValue(value);
          ctx.setOpen(false);
          ctx.triggerRef.current?.focus();
        }}
        onPointerMove={(event) => {
          onPointerMove?.(event);
          if (!disabled && document.activeElement !== event.currentTarget) {
            event.currentTarget.focus({ preventScroll: true });
          }
        }}
        {...props}
      >
        {children}
      </div>
    </ItemContext.Provider>
  );
}

export function SelectItemTextPrimitive({
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  ref?: React.Ref<HTMLSpanElement>;
}) {
  return <span {...props}>{children}</span>;
}

export function SelectItemIndicatorPrimitive({
  children,
  forceMount = false,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  forceMount?: boolean;
  ref?: React.Ref<HTMLSpanElement>;
}) {
  const item = React.useContext(ItemContext);
  if (!forceMount && !item.selected) return null;
  return <span {...props}>{children}</span>;
}

export function SelectSeparatorPrimitive({
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  ref?: React.Ref<HTMLDivElement>;
}) {
  return <div role="separator" aria-hidden {...props} />;
}

function SelectScrollButtonPrimitive({
  direction,
  children,
  onPointerEnter,
  onPointerLeave,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  direction: "up" | "down";
  ref?: React.Ref<HTMLDivElement>;
}) {
  const ctx = useSelect("SelectScrollButton");
  const timer = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const visible =
    direction === "up" ? ctx.scrollState.up : ctx.scrollState.down;
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  };
  React.useEffect(() => stop, []);
  if (!visible) return null;
  return (
    <div
      aria-hidden
      data-nexus-select-scroll={direction}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        stop();
        timer.current = setInterval(() => {
          ctx.viewportRef.current?.scrollBy({
            top: direction === "up" ? -24 : 24,
          });
        }, 50);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        stop();
      }}
      {...props}
    >
      {children}
    </div>
  );
}

export function SelectScrollUpButtonPrimitive(
  props: React.HTMLAttributes<HTMLDivElement> & {
    ref?: React.Ref<HTMLDivElement>;
  },
) {
  return <SelectScrollButtonPrimitive direction="up" {...props} />;
}

export function SelectScrollDownButtonPrimitive(
  props: React.HTMLAttributes<HTMLDivElement> & {
    ref?: React.Ref<HTMLDivElement>;
  },
) {
  return <SelectScrollButtonPrimitive direction="down" {...props} />;
}
