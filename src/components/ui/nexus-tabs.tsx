"use client";

// NexusLink owned Tabs (§54): WAI-ARIA tabs pattern on native
// buttons — roving tabindex, arrow/Home/End navigation following
// reading direction, automatic or manual activation.

import * as React from "react";

import { tabsNextIndex } from "./nexus-core";
import { Slot } from "./nexus-primitives";

interface TabsContextValue {
  value: string | undefined;
  select: (value: string) => void;
  orientation: "horizontal" | "vertical";
  dir: "ltr" | "rtl" | undefined;
  activationMode: "automatic" | "manual";
  baseId: string;
  firstValue: string | undefined;
  register: (value: string, disabled: boolean) => () => void;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

function useTabs(part: string): TabsContextValue {
  const ctx = React.useContext(TabsContext);
  if (!ctx) throw new Error(`${part} must be used within Tabs`);
  return ctx;
}

export interface TabsRootProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "defaultValue" | "dir" | "onChange"
> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  orientation?: "horizontal" | "vertical";
  dir?: "ltr" | "rtl";
  activationMode?: "automatic" | "manual";
  ref?: React.Ref<HTMLDivElement>;
}

export function TabsRoot({
  value: controlled,
  defaultValue,
  onValueChange,
  orientation = "horizontal",
  dir,
  activationMode = "automatic",
  children,
  ref,
  ...props
}: TabsRootProps) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue);
  const value = controlled ?? uncontrolled;
  const baseId = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [registered, setRegistered] = React.useState<
    { value: string; disabled: boolean }[]
  >([]);
  const register = React.useCallback((v: string, disabled: boolean) => {
    setRegistered((prev) =>
      prev.some((entry) => entry.value === v)
        ? prev.map((entry) => (entry.value === v ? { value: v, disabled } : entry))
        : [...prev, { value: v, disabled }],
    );
    return () =>
      setRegistered((prev) => prev.filter((entry) => entry.value !== v));
  }, []);
  const select = React.useCallback(
    (next: string) => {
      if (controlled === undefined) setUncontrolled(next);
      onValueChange?.(next);
    },
    [controlled, onValueChange],
  );
  const firstValue = registered.find((entry) => !entry.disabled)?.value;
  const ctx = React.useMemo<TabsContextValue>(
    () => ({
      value,
      select,
      orientation,
      dir,
      activationMode,
      baseId,
      firstValue,
      register,
    }),
    [value, select, orientation, dir, activationMode, baseId, firstValue, register],
  );
  return (
    <TabsContext.Provider value={ctx}>
      <div ref={ref} dir={dir} data-orientation={orientation} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export interface TabsListProps extends React.HTMLAttributes<HTMLDivElement> {
  loop?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

export function TabsListPrimitive({
  loop = true,
  onKeyDown,
  ref,
  ...props
}: TabsListProps) {
  const ctx = useTabs("TabsList");
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    const list = event.currentTarget;
    const tabs = Array.from(
      list.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled])'),
    );
    const current = tabs.indexOf(document.activeElement as HTMLElement);
    if (current === -1) return;
    const dir =
      ctx.dir ??
      (getComputedStyle(list).direction === "rtl" ? "rtl" : "ltr");
    const next = tabsNextIndex(
      current,
      tabs.length,
      event.key,
      dir,
      ctx.orientation,
      loop,
    );
    if (next === null) return;
    event.preventDefault();
    tabs[next].focus();
    if (ctx.activationMode === "automatic") tabs[next].click();
  };
  return (
    <div
      ref={ref}
      role="tablist"
      aria-orientation={ctx.orientation}
      data-orientation={ctx.orientation}
      onKeyDown={handleKeyDown}
      {...props}
    />
  );
}

export interface TabsTriggerProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "value"
> {
  value: string;
  asChild?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}

export function TabsTriggerPrimitive({
  value,
  asChild,
  disabled,
  onClick,
  ref,
  ...props
}: TabsTriggerProps) {
  const ctx = useTabs("TabsTrigger");
  const selected = ctx.value === value;
  const { register } = ctx;
  React.useEffect(
    () => register(value, Boolean(disabled)),
    [register, value, disabled],
  );
  const tabbable = selected || (ctx.value === undefined && ctx.firstValue === value);
  const triggerProps = {
    ...props,
    ref,
    type: "button" as const,
    role: "tab",
    id: `${ctx.baseId}-trigger-${value}`,
    "aria-selected": selected,
    "aria-controls": `${ctx.baseId}-content-${value}`,
    "data-state": selected ? "active" : "inactive",
    "data-orientation": ctx.orientation,
    "data-disabled": disabled ? "" : undefined,
    disabled,
    tabIndex: tabbable ? 0 : -1,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(event);
      if (!event.defaultPrevented && !disabled) ctx.select(value);
    },
  };
  if (asChild) {
    return <Slot {...triggerProps}>{props.children}</Slot>;
  }
  return <button {...triggerProps} />;
}

export interface TabsContentProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
  forceMount?: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

export function TabsContentPrimitive({
  value,
  forceMount,
  hidden,
  ref,
  ...props
}: TabsContentProps) {
  const ctx = useTabs("TabsContent");
  const selected = ctx.value === value;
  if (!selected && !forceMount) return null;
  return (
    <div
      ref={ref}
      role="tabpanel"
      id={`${ctx.baseId}-content-${value}`}
      aria-labelledby={`${ctx.baseId}-trigger-${value}`}
      tabIndex={0}
      hidden={hidden ?? !selected}
      data-state={selected ? "active" : "inactive"}
      data-orientation={ctx.orientation}
      {...props}
    />
  );
}
