"use client";

// NexusLink owned primitives (§54). Same public surface the ui/*
// wrappers exposed over Radix, implemented on native elements:
// keyboard activation is the browser's own button behaviour, RTL
// follows logical direction, no UI library underneath.

import * as React from "react";

import {
  ariaChecked,
  checkedDataState,
  mergeSlotProps,
  nextChecked,
  progressDataState,
  progressPercent,
  separatorAttrs,
  type CheckedState,
} from "./nexus-core";

export type { CheckedState };

/** Renders its single child with merged props (asChild support). */
export function Slot({
  children,
  ref,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  children?: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
}) {
  if (!React.isValidElement(children)) {
    throw new Error("Slot expects a single element child");
  }
  const child = children as React.ReactElement<Record<string, unknown>>;
  const childRef = (child.props as { ref?: React.Ref<HTMLElement> }).ref;
  const merged = mergeSlotProps(
    props as Record<string, unknown>,
    child.props,
  );
  if (ref || childRef) {
    merged.ref = (node: HTMLElement | null) => {
      for (const r of [childRef, ref]) {
        if (typeof r === "function") r(node);
        else if (r && typeof r === "object") {
          (r as { current: HTMLElement | null }).current = node;
        }
      }
    };
  }
  return React.cloneElement(child, merged);
}

/** Controlled/uncontrolled boolean-or-indeterminate state. */
function useCheckedState(
  controlled: CheckedState | undefined,
  defaultChecked: CheckedState | undefined,
  onCheckedChange?: (checked: boolean) => void,
): [CheckedState, () => void] {
  const [uncontrolled, setUncontrolled] = React.useState<CheckedState>(
    defaultChecked ?? false,
  );
  const checked = controlled ?? uncontrolled;
  const toggle = React.useCallback(() => {
    const next = nextChecked(checked);
    if (controlled === undefined) setUncontrolled(next);
    onCheckedChange?.(next);
  }, [checked, controlled, onCheckedChange]);
  return [checked, toggle];
}

export interface TogglePrimitiveProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  "onChange" | "value" | "defaultValue" | "checked" | "defaultChecked"
> {
  checked?: CheckedState;
  defaultChecked?: CheckedState;
  onCheckedChange?: (checked: boolean) => void;
  name?: string;
  value?: string;
  required?: boolean;
}

function HiddenFormInput({
  name,
  value,
  checked,
  required,
  disabled,
}: {
  name?: string;
  value?: string;
  checked: CheckedState;
  required?: boolean;
  disabled?: boolean;
}) {
  if (!name) return null;
  return (
    <input
      type="checkbox"
      name={name}
      value={value ?? "on"}
      checked={checked === true}
      required={required}
      disabled={disabled}
      aria-hidden
      tabIndex={-1}
      readOnly
      style={{
        position: "absolute",
        opacity: 0,
        pointerEvents: "none",
        margin: 0,
      }}
    />
  );
}

export function SwitchPrimitive({
  checked: controlled,
  defaultChecked,
  onCheckedChange,
  name,
  value,
  required,
  disabled,
  onClick,
  children,
  type,
  ...props
}: TogglePrimitiveProps & { checked?: boolean; defaultChecked?: boolean }) {
  const [checked, toggle] = useCheckedState(
    controlled,
    defaultChecked,
    onCheckedChange,
  );
  const state = checkedDataState(checked);
  return (
    <>
      <button
        type={type ?? "button"}
        role="switch"
        aria-checked={checked === true}
        data-state={state}
        disabled={disabled}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) toggle();
        }}
        {...props}
      >
        {React.Children.map(children, (child) =>
          React.isValidElement(child)
            ? React.cloneElement(
                child as React.ReactElement<Record<string, unknown>>,
                { "data-state": state },
              )
            : child,
        )}
      </button>
      <HiddenFormInput
        name={name}
        value={value}
        checked={checked}
        required={required}
        disabled={disabled}
      />
    </>
  );
}

export function CheckboxPrimitive({
  checked: controlled,
  defaultChecked,
  onCheckedChange,
  name,
  value,
  required,
  disabled,
  onClick,
  children,
  type,
  ...props
}: TogglePrimitiveProps) {
  const [checked, toggle] = useCheckedState(
    controlled,
    defaultChecked,
    onCheckedChange,
  );
  const state = checkedDataState(checked);
  return (
    <>
      <button
        type={type ?? "button"}
        role="checkbox"
        aria-checked={ariaChecked(checked)}
        data-state={state}
        disabled={disabled}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented) toggle();
        }}
        {...props}
      >
        {checked !== false ? children : null}
      </button>
      <HiddenFormInput
        name={name}
        value={value}
        checked={checked}
        required={required}
        disabled={disabled}
      />
    </>
  );
}

export interface ProgressPrimitiveProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "children"
> {
  value?: number | null;
  max?: number;
  indicatorClassName?: string;
  indicatorSlot?: string;
}

export function ProgressPrimitive({
  value,
  max = 100,
  indicatorClassName,
  indicatorSlot,
  ...props
}: ProgressPrimitiveProps) {
  const pct = progressPercent(value, max);
  const state = progressDataState(value, max);
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={pct == null ? undefined : Math.round(pct)}
      data-state={state}
      data-value={value ?? undefined}
      data-max={max}
      {...props}
    >
      <div
        data-slot={indicatorSlot}
        data-state={state}
        className={indicatorClassName}
        style={{
          // Logical start edge: fills from the right in RTL, left in LTR.
          insetInlineStart: 0,
          width: pct == null ? "100%" : `${pct}%`,
        }}
      />
    </div>
  );
}

export interface SeparatorPrimitiveProps extends React.HTMLAttributes<HTMLDivElement> {
  orientation?: "horizontal" | "vertical";
  decorative?: boolean;
}

export function SeparatorPrimitive({
  orientation = "horizontal",
  decorative = true,
  ...props
}: SeparatorPrimitiveProps) {
  return (
    <div
      data-orientation={orientation}
      {...separatorAttrs(orientation, decorative)}
      {...props}
    />
  );
}

export function LabelPrimitive({
  onMouseDown,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      onMouseDown={(event) => {
        onMouseDown?.(event);
        // Double-click on a label must not select its text (Radix parity);
        // a single click still focuses/activates the labelled control.
        if (!event.defaultPrevented && event.detail > 1) {
          event.preventDefault();
        }
      }}
      {...props}
    />
  );
}
