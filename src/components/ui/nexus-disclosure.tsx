"use client";

// NexusLink owned disclosure primitives (§54): accordion and
// collapsible on native buttons. Header keyboard navigation follows
// the optional WAI-ARIA accordion pattern; content is a labelled
// region, hidden while closed unless forceMount.

import * as React from "react";

import {
  accordionIsOpen,
  accordionKeyboardIndex,
  accordionNextValue,
} from "./nexus-core";
import { Slot } from "./nexus-primitives";

function useControllable<T>(
  controlled: T | undefined,
  defaultValue: T,
  onChange?: (value: T) => void,
): [T, (value: T) => void] {
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue);
  const value = controlled ?? uncontrolled;
  const set = React.useCallback(
    (next: T) => {
      if (controlled === undefined) setUncontrolled(next);
      onChange?.(next);
    },
    [controlled, onChange],
  );
  return [value, set];
}

/** Measured content height exposed for the open/close animation. */
function useContentHeight(open: boolean) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = React.useState(0);
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setHeight(node.scrollHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);
  return { ref, height };
}

function contentStyle(
  height: number,
  style: React.CSSProperties | undefined,
): React.CSSProperties {
  return {
    ...style,
    ["--nexus-accordion-content-height" as string]: `${height}px`,
    ["--nexus-collapsible-content-height" as string]: `${height}px`,
  } as React.CSSProperties;
}

// --- Collapsible ---

interface CollapsibleContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  contentId: string;
  disabled?: boolean;
}

const CollapsibleContext =
  React.createContext<CollapsibleContextValue | null>(null);

function useCollapsibleContext(part: string) {
  const ctx = React.useContext(CollapsibleContext);
  if (!ctx) throw new Error(`${part} must be used within Collapsible`);
  return ctx;
}

export interface CollapsibleRootProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "defaultValue" | "onChange"
> {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  asChild?: boolean;
}

export function CollapsibleRoot({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  disabled,
  asChild,
  children,
  ...props
}: CollapsibleRootProps) {
  const [open, setOpen] = useControllable(controlled, defaultOpen, onOpenChange);
  const contentId = React.useId();
  const ctx = React.useMemo(
    () => ({ open, setOpen, contentId, disabled }),
    [open, setOpen, contentId, disabled],
  );
  const Comp = asChild ? Slot : "div";
  return (
    <CollapsibleContext.Provider value={ctx}>
      <Comp data-state={open ? "open" : "closed"} data-disabled={disabled || undefined} {...props}>
        {children}
      </Comp>
    </CollapsibleContext.Provider>
  );
}

export interface CollapsibleTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
}

export function CollapsibleTriggerPrimitive({
  asChild,
  onClick,
  disabled,
  type,
  ...props
}: CollapsibleTriggerProps) {
  const ctx = useCollapsibleContext("CollapsibleTrigger");
  const isDisabled = disabled ?? ctx.disabled;
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      type={asChild ? undefined : (type ?? "button")}
      aria-expanded={ctx.open}
      aria-controls={ctx.contentId}
      data-state={ctx.open ? "open" : "closed"}
      data-disabled={isDisabled || undefined}
      disabled={asChild ? undefined : isDisabled}
      onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
        onClick?.(event);
        if (!event.defaultPrevented && !isDisabled) ctx.setOpen(!ctx.open);
      }}
      {...props}
    />
  );
}

export interface CollapsibleContentProps extends React.HTMLAttributes<HTMLDivElement> {
  forceMount?: true;
  asChild?: boolean;
}

export function CollapsibleContentPrimitive({
  forceMount,
  asChild,
  style,
  hidden,
  ...props
}: CollapsibleContentProps) {
  const ctx = useCollapsibleContext("CollapsibleContent");
  const { ref, height } = useContentHeight(ctx.open);
  const Comp = asChild ? Slot : "div";
  return (
    <Comp
      ref={asChild ? undefined : ref}
      id={ctx.contentId}
      data-state={ctx.open ? "open" : "closed"}
      data-disabled={ctx.disabled || undefined}
      hidden={hidden ?? (!ctx.open && !forceMount)}
      style={contentStyle(height, style)}
      {...props}
    />
  );
}

// --- Accordion ---

interface AccordionContextValue {
  value: string | string[];
  toggle: (item: string) => void;
  registerTrigger: (node: HTMLButtonElement | null) => void;
  triggersRef: React.RefObject<(HTMLButtonElement | null)[]>;
  orientation: "horizontal" | "vertical";
  dir?: "ltr" | "rtl";
  disabled?: boolean;
}

const AccordionContext = React.createContext<AccordionContextValue | null>(
  null,
);

interface AccordionItemContextValue {
  value: string;
  open: boolean;
  disabled?: boolean;
  triggerId: string;
  contentId: string;
}

const AccordionItemContext =
  React.createContext<AccordionItemContextValue | null>(null);

function useAccordionItem(part: string) {
  const ctx = React.useContext(AccordionItemContext);
  if (!ctx) throw new Error(`${part} must be used within AccordionItem`);
  return ctx;
}

export type AccordionRootProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "defaultValue" | "onChange" | "dir"
> & {
  type: "single" | "multiple";
  value?: string | string[];
  defaultValue?: string | string[];
  onValueChange?: (value: string & string[]) => void;
  collapsible?: boolean;
  orientation?: "horizontal" | "vertical";
  dir?: "ltr" | "rtl";
  disabled?: boolean;
  asChild?: boolean;
};

export function AccordionRoot({
  type,
  value: controlled,
  defaultValue,
  onValueChange,
  collapsible = false,
  orientation = "vertical",
  dir,
  disabled,
  asChild,
  children,
  ...props
}: AccordionRootProps) {
  const fallback = type === "multiple" ? [] : "";
  const [value, setValue] = useControllable<string | string[]>(
    controlled,
    defaultValue ?? fallback,
    onValueChange as ((value: string | string[]) => void) | undefined,
  );
  const triggersRef = React.useRef<(HTMLButtonElement | null)[]>([]);
  const toggle = React.useCallback(
    (item: string) => {
      setValue(accordionNextValue(value, item, type, collapsible));
    },
    [value, setValue, type, collapsible],
  );
  const registerTrigger = React.useCallback(
    (node: HTMLButtonElement | null) => {
      if (node && !triggersRef.current.includes(node)) {
        triggersRef.current.push(node);
      }
      triggersRef.current = triggersRef.current.filter(
        (n) => n && n.isConnected !== false,
      );
    },
    [],
  );
  const ctx = React.useMemo(
    () => ({
      value,
      toggle,
      registerTrigger,
      triggersRef,
      orientation,
      dir,
      disabled,
    }),
    [value, toggle, registerTrigger, orientation, dir, disabled],
  );
  const Comp = asChild ? Slot : "div";
  return (
    <AccordionContext.Provider value={ctx}>
      <Comp dir={dir} data-orientation={orientation} {...props}>
        {children}
      </Comp>
    </AccordionContext.Provider>
  );
}

export interface AccordionItemProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
  disabled?: boolean;
  asChild?: boolean;
}

export function AccordionItemPrimitive({
  value,
  disabled,
  asChild,
  children,
  ...props
}: AccordionItemProps) {
  const root = React.useContext(AccordionContext);
  if (!root) throw new Error("AccordionItem must be used within Accordion");
  const triggerId = React.useId();
  const contentId = React.useId();
  const open = accordionIsOpen(root.value, value);
  const ctx = React.useMemo(
    () => ({
      value,
      open,
      disabled: disabled ?? root.disabled,
      triggerId,
      contentId,
    }),
    [value, open, disabled, root.disabled, triggerId, contentId],
  );
  const Comp = asChild ? Slot : "div";
  return (
    <AccordionItemContext.Provider value={ctx}>
      <Comp
        data-state={open ? "open" : "closed"}
        data-disabled={ctx.disabled || undefined}
        data-orientation={root.orientation}
        {...props}
      >
        {children}
      </Comp>
    </AccordionItemContext.Provider>
  );
}

export interface AccordionHeaderProps extends React.HTMLAttributes<HTMLHeadingElement> {
  asChild?: boolean;
}

export function AccordionHeaderPrimitive({
  asChild,
  ...props
}: AccordionHeaderProps) {
  const root = React.useContext(AccordionContext);
  const item = useAccordionItem("AccordionHeader");
  const Comp = asChild ? Slot : "h3";
  return (
    <Comp
      data-state={item.open ? "open" : "closed"}
      data-disabled={item.disabled || undefined}
      data-orientation={root?.orientation}
      {...props}
    />
  );
}

export interface AccordionTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
}

export function AccordionTriggerPrimitive({
  asChild,
  onClick,
  onKeyDown,
  disabled,
  type,
  ref,
  ...props
}: AccordionTriggerProps & { ref?: React.Ref<HTMLButtonElement> }) {
  const root = React.useContext(AccordionContext);
  const item = useAccordionItem("AccordionTrigger");
  if (!root) throw new Error("AccordionTrigger must be used within Accordion");
  const isDisabled = disabled ?? item.disabled;
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      ref={(node: HTMLButtonElement | null) => {
        root.registerTrigger(node);
        if (typeof ref === "function") ref(node);
        else if (ref && typeof ref === "object") {
          (ref as { current: HTMLButtonElement | null }).current = node;
        }
      }}
      type={asChild ? undefined : (type ?? "button")}
      id={item.triggerId}
      aria-expanded={item.open}
      aria-controls={item.contentId}
      data-state={item.open ? "open" : "closed"}
      data-disabled={isDisabled || undefined}
      data-orientation={root.orientation}
      disabled={asChild ? undefined : isDisabled}
      onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
        onClick?.(event);
        if (!event.defaultPrevented && !isDisabled) root.toggle(item.value);
      }}
      onKeyDown={(event: React.KeyboardEvent<HTMLButtonElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        const triggers = root.triggersRef.current.filter(
          (n): n is HTMLButtonElement => n !== null && !n.disabled,
        );
        const current = triggers.indexOf(event.currentTarget);
        if (current < 0) return;
        const next = accordionKeyboardIndex(current, triggers.length, event.key);
        if (next !== null && next !== current) {
          event.preventDefault();
          triggers[next]?.focus();
        }
      }}
      {...props}
    />
  );
}

export interface AccordionContentProps extends React.HTMLAttributes<HTMLDivElement> {
  forceMount?: true;
  asChild?: boolean;
}

export function AccordionContentPrimitive({
  forceMount,
  asChild,
  style,
  hidden,
  ...props
}: AccordionContentProps) {
  const root = React.useContext(AccordionContext);
  const item = useAccordionItem("AccordionContent");
  const { ref, height } = useContentHeight(item.open);
  const Comp = asChild ? Slot : "div";
  return (
    <Comp
      ref={asChild ? undefined : ref}
      id={item.contentId}
      role="region"
      aria-labelledby={item.triggerId}
      data-state={item.open ? "open" : "closed"}
      data-disabled={item.disabled || undefined}
      data-orientation={root?.orientation}
      hidden={hidden ?? (!item.open && !forceMount)}
      style={contentStyle(height, style)}
      {...props}
    />
  );
}
