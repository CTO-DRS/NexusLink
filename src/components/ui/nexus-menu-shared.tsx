"use client";

// NexusLink owned menu engine (§54), shared by dropdown-menu and
// context-menu: roving focus over enabled items, arrow/Home/End/
// Page navigation, typeahead, submenu open/close following
// reading direction, checkbox/radio items with indicators.

import * as React from "react";

import {
  ariaChecked,
  checkedDataState,
  menuNextIndex,
  menuTypeaheadIndex,
  nextChecked,
  type CheckedState,
} from "./nexus-core";
import { directionOf, mergeRefs } from "./nexus-overlay";
import { Slot } from "./nexus-primitives";

export interface MenuContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  rootId: string;
  contentId: string;
  triggerRef: React.RefObject<HTMLElement | null>;
  /** Which item focus lands on when content opens. */
  openFocus: React.RefObject<"first" | "last" | "none">;
  closeAndFocusTrigger: () => void;
}

export const MenuContext = React.createContext<MenuContextValue | null>(null);

export function useMenu(part: string): MenuContextValue {
  const ctx = React.useContext(MenuContext);
  if (!ctx) throw new Error(`${part} must be used within a menu`);
  return ctx;
}

interface SubContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  contentId: string;
  /** Hover intent timers shared by sub trigger and content. */
  scheduleOpen: () => void;
  scheduleClose: () => void;
  cancelTimers: () => void;
}

export const SubContext = React.createContext<SubContextValue | null>(null);

interface ItemContextValue {
  checked: CheckedState;
}

const ItemContext = React.createContext<ItemContextValue>({ checked: false });

export function menuItems(content: HTMLElement): HTMLElement[] {
  return [
    ...content.querySelectorAll<HTMLElement>(
      ":scope > [data-nexus-menu-item], :scope [data-nexus-menu-group] > [data-nexus-menu-item]",
    ),
  ];
}

function enabledFlags(items: HTMLElement[]): boolean[] {
  return items.map((el) => el.hasAttribute("data-disabled"));
}

/**
 * Keyboard handling for a menu content element: navigation,
 * typeahead, activation, submenu direction keys, Escape/Tab.
 * Returns true when the key was handled.
 */
export function handleMenuKeyDown(
  event: React.KeyboardEvent,
  content: HTMLElement,
  options: {
    onEscape: () => void;
    onTab: () => void;
    typeahead: React.RefObject<{ buffer: string; at: number }>;
    /** Arrow key that closes this (sub)menu, if any. */
    closeKey?: string;
    onCloseKey?: () => void;
  },
): boolean {
  const items = menuItems(content);
  const current = items.indexOf(document.activeElement as HTMLElement);
  const key = event.key;

  if (key === "Escape") {
    event.preventDefault();
    options.onEscape();
    return true;
  }
  if (key === "Tab") {
    options.onTab();
    return true;
  }
  if (options.closeKey && key === options.closeKey && current >= 0) {
    // Only when the focused item is not itself a submenu trigger
    // that would consume the opposite direction.
    event.preventDefault();
    options.onCloseKey?.();
    return true;
  }
  const next = menuNextIndex(current, enabledFlags(items), key);
  if (next !== null) {
    event.preventDefault();
    items[next]?.focus();
    return true;
  }
  if ((key === "Enter" || key === " ") && current >= 0) {
    event.preventDefault();
    items[current].click();
    return true;
  }
  if (
    key.length === 1 &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    key !== " "
  ) {
    const now = Date.now();
    const state = options.typeahead.current;
    state.buffer = now - state.at > 1000 ? key : state.buffer + key;
    state.at = now;
    const labels = items.map(
      (el) => el.getAttribute("data-text-value") ?? el.textContent ?? "",
    );
    const index = menuTypeaheadIndex(
      labels,
      enabledFlags(items),
      state.buffer,
      current,
    );
    if (index >= 0) items[index].focus();
    return true;
  }
  return false;
}

export function focusMenuItem(
  content: HTMLElement,
  which: "first" | "last",
): void {
  const items = menuItems(content);
  const index = menuNextIndex(
    which === "first" ? -1 : items.length,
    enabledFlags(items),
    which === "first" ? "ArrowDown" : "ArrowUp",
  );
  if (index !== null) items[index]?.focus();
  else content.focus();
}

export interface MenuItemProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "onSelect" | "dir"
> {
  disabled?: boolean;
  onSelect?: (event: Event) => void;
  textValue?: string;
  ref?: React.Ref<HTMLDivElement>;
}

interface InternalItemProps extends MenuItemProps {
  itemRole: "menuitem" | "menuitemcheckbox" | "menuitemradio";
  checked?: CheckedState;
  /** Runs on activation; return false to keep the menu open. */
  activate?: () => boolean | void;
}

function MenuItemBase({
  itemRole: role,
  checked,
  activate,
  disabled = false,
  onSelect,
  textValue,
  onClick,
  onPointerMove,
  onKeyDown,
  ref,
  children,
  ...props
}: InternalItemProps) {
  const ctx = useMenu("MenuItem");
  return (
    <ItemContext.Provider value={{ checked: checked ?? false }}>
      <div
        ref={ref}
        role={role}
        tabIndex={-1}
        aria-checked={
          role === "menuitem" ? undefined : ariaChecked(checked ?? false)
        }
        aria-disabled={disabled || undefined}
        data-nexus-menu-item=""
        data-disabled={disabled ? "" : undefined}
        data-state={
          role === "menuitem" ? undefined : checkedDataState(checked ?? false)
        }
        data-text-value={textValue}
        onClick={(event) => {
          if (disabled) return;
          onClick?.(event);
          const selectEvent = new Event("menuSelect", { cancelable: true });
          onSelect?.(selectEvent);
          if (selectEvent.defaultPrevented) return;
          const keepOpen = activate?.() === false;
          if (!keepOpen) ctx.closeAndFocusTrigger();
        }}
        onPointerMove={(event) => {
          onPointerMove?.(event);
          if (!disabled && document.activeElement !== event.currentTarget) {
            event.currentTarget.focus({ preventScroll: true });
          }
        }}
        onKeyDown={onKeyDown}
        {...props}
      >
        {children}
      </div>
    </ItemContext.Provider>
  );
}

export function MenuItemPrimitive(props: MenuItemProps) {
  return <MenuItemBase itemRole="menuitem" {...props} />;
}

export interface MenuCheckboxItemProps extends MenuItemProps {
  checked?: CheckedState;
  onCheckedChange?: (checked: boolean) => void;
}

export function MenuCheckboxItemPrimitive({
  checked = false,
  onCheckedChange,
  ...props
}: MenuCheckboxItemProps) {
  return (
    <MenuItemBase
      itemRole="menuitemcheckbox"
      checked={checked}
      activate={() => onCheckedChange?.(nextChecked(checked))}
      {...props}
    />
  );
}

interface RadioGroupValue {
  value?: string;
  onValueChange?: (value: string) => void;
}

const RadioGroupContext = React.createContext<RadioGroupValue>({});

export function MenuRadioGroupPrimitive({
  value,
  onValueChange,
  children,
  ...props
}: RadioGroupValue &
  React.HTMLAttributes<HTMLDivElement> & {
    ref?: React.Ref<HTMLDivElement>;
  }) {
  const ctxValue = React.useMemo(
    () => ({ value, onValueChange }),
    [value, onValueChange],
  );
  return (
    <RadioGroupContext.Provider value={ctxValue}>
      <div role="group" data-nexus-menu-group="" {...props}>
        {children}
      </div>
    </RadioGroupContext.Provider>
  );
}

export interface MenuRadioItemProps extends MenuItemProps {
  value: string;
}

export function MenuRadioItemPrimitive({
  value,
  ...props
}: MenuRadioItemProps) {
  const group = React.useContext(RadioGroupContext);
  return (
    <MenuItemBase
      itemRole="menuitemradio"
      checked={group.value === value}
      activate={() => group.onValueChange?.(value)}
      {...props}
    />
  );
}

export function MenuItemIndicatorPrimitive({
  children,
  forceMount = false,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  forceMount?: boolean;
  ref?: React.Ref<HTMLSpanElement>;
}) {
  const item = React.useContext(ItemContext);
  if (!forceMount && item.checked === false) return null;
  return <span {...props}>{children}</span>;
}

export function MenuGroupPrimitive({
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  ref?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div role="group" data-nexus-menu-group="" {...props}>
      {children}
    </div>
  );
}

export function MenuLabelPrimitive({
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  ref?: React.Ref<HTMLDivElement>;
}) {
  return <div {...props}>{children}</div>;
}

export function MenuSeparatorPrimitive({
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  ref?: React.Ref<HTMLDivElement>;
}) {
  return <div role="separator" aria-orientation="horizontal" {...props} />;
}

export function MenuPortalPrimitive({
  children,
}: {
  children?: React.ReactNode;
  container?: HTMLElement | null;
  [key: `data-${string}`]: string | undefined;
}) {
  return <>{children}</>;
}

/** Submenu root: hover intent + open state for trigger/content. */
export function MenuSubPrimitive({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  children,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
  [key: `data-${string}`]: string | undefined;
}) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen);
  const open = controlled ?? uncontrolled;
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const contentId = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (controlled === undefined) setUncontrolled(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );
  const cancelTimers = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const ctx = React.useMemo<SubContextValue>(
    () => ({
      open,
      setOpen,
      triggerRef,
      contentId: `nexus-submenu-${contentId}`,
      cancelTimers,
      scheduleOpen: () => {
        cancelTimers();
        timer.current = setTimeout(() => setOpen(true), 100);
      },
      scheduleClose: () => {
        cancelTimers();
        timer.current = setTimeout(() => setOpen(false), 200);
      },
    }),
    [open, setOpen, contentId, cancelTimers],
  );
  React.useEffect(() => cancelTimers, [cancelTimers]);
  return <SubContext.Provider value={ctx}>{children}</SubContext.Provider>;
}

export interface MenuSubTriggerProps extends Omit<
  MenuItemProps,
  "onSelect"
> {
  /** Set by the submenu content wrapper to focus its first item. */
  onOpenFocusFirst?: () => void;
}

export function MenuSubTriggerPrimitive({
  disabled = false,
  onClick,
  onPointerMove,
  onKeyDown,
  ref,
  children,
  ...props
}: MenuSubTriggerProps) {
  const sub = React.useContext(SubContext);
  if (!sub) throw new Error("MenuSubTrigger must be used within MenuSub");
  const openKey = (el: HTMLElement) =>
    directionOf(el) === "rtl" ? "ArrowLeft" : "ArrowRight";
  return (
    <div
      ref={mergeRefs(sub.triggerRef, ref)}
      role="menuitem"
      tabIndex={-1}
      aria-haspopup="menu"
      aria-expanded={sub.open}
      aria-controls={sub.contentId}
      aria-disabled={disabled || undefined}
      data-nexus-menu-item=""
      data-nexus-sub-trigger=""
      data-disabled={disabled ? "" : undefined}
      data-state={sub.open ? "open" : "closed"}
      onClick={(event) => {
        if (disabled) return;
        onClick?.(event);
        sub.setOpen(!sub.open);
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        if (disabled) return;
        if (document.activeElement !== event.currentTarget) {
          event.currentTarget.focus({ preventScroll: true });
        }
        if (!sub.open) sub.scheduleOpen();
        else sub.cancelTimers();
      }}
      onPointerLeave={() => {
        if (sub.open) sub.scheduleClose();
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (disabled || event.defaultPrevented) return;
        if (
          event.key === openKey(event.currentTarget) ||
          event.key === "Enter" ||
          event.key === " "
        ) {
          event.preventDefault();
          event.stopPropagation();
          sub.setOpen(true);
          // Content focuses its first item on open via effect flag.
          sub.triggerRef.current?.setAttribute(
            "data-nexus-sub-focus",
            "first",
          );
        }
      }}
      {...props}
    >
      {children}
    </div>
  );
}

export { Slot };
