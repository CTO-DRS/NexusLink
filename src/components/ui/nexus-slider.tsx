"use client";

// NexusLink owned Slider (§54): pointer capture drag, keyboard model
// (arrows/PageUp/PageDown/Home/End, RTL-aware), role=slider thumbs
// with aria values, logical inline positioning so RTL fills from
// the right. Multi-thumb values keep order and minimum spacing.

import * as React from "react";

import {
  sliderKeyboardValue,
  sliderPercent,
  sliderSnap,
  sliderValueFromRatio,
} from "./nexus-core";

export interface SliderRootProps extends Omit<
  React.HTMLAttributes<HTMLSpanElement>,
  "defaultValue" | "dir" | "onChange"
> {
  value?: number[];
  defaultValue?: number[];
  onValueChange?: (value: number[]) => void;
  onValueCommit?: (value: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  minStepsBetweenThumbs?: number;
  orientation?: "horizontal" | "vertical";
  dir?: "ltr" | "rtl";
  disabled?: boolean;
  inverted?: boolean;
  name?: string;
  trackClassName?: string;
  rangeClassName?: string;
  thumbClassName?: string;
  ref?: React.Ref<HTMLSpanElement>;
}

export function SliderRoot({
  value: controlled,
  defaultValue,
  onValueChange,
  onValueCommit,
  min = 0,
  max = 100,
  step = 1,
  minStepsBetweenThumbs = 0,
  orientation = "horizontal",
  dir,
  disabled,
  inverted = false,
  name,
  trackClassName,
  rangeClassName,
  thumbClassName,
  className,
  style,
  onPointerDown,
  "aria-label": ariaLabel,
  ref,
  ...props
}: SliderRootProps) {
  const [uncontrolled, setUncontrolled] = React.useState<number[]>(
    () => defaultValue ?? [min],
  );
  const values = (controlled ?? uncontrolled).map((v) =>
    sliderSnap(v, min, max, step),
  );
  const rootRef = React.useRef<HTMLSpanElement | null>(null);
  const dragIndex = React.useRef<number | null>(null);

  const commit = React.useCallback(
    (next: number[], final: boolean) => {
      if (controlled === undefined) setUncontrolled(next);
      onValueChange?.(next);
      if (final) onValueCommit?.(next);
    },
    [controlled, onValueChange, onValueCommit],
  );

  const bounded = React.useCallback(
    (index: number, raw: number, base: number[]): number => {
      const gap = minStepsBetweenThumbs * step;
      const low = index > 0 ? base[index - 1] + gap : min;
      const high = index < base.length - 1 ? base[index + 1] - gap : max;
      return sliderSnap(Math.min(high, Math.max(low, raw)), min, max, step);
    },
    [max, min, minStepsBetweenThumbs, step],
  );

  const valueAtPointer = (event: React.PointerEvent): number => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return values[0] ?? min;
    let ratio: number;
    if (orientation === "vertical") {
      ratio = rect.height ? 1 - (event.clientY - rect.top) / rect.height : 0;
    } else {
      const rtl =
        dir === "rtl" ||
        (dir === undefined &&
          rootRef.current !== null &&
          getComputedStyle(rootRef.current).direction === "rtl");
      const fromLeft = rect.width ? (event.clientX - rect.left) / rect.width : 0;
      ratio = rtl ? 1 - fromLeft : fromLeft;
    }
    return sliderValueFromRatio(ratio, min, max, step, inverted);
  };

  const nearestIndex = (target: number): number => {
    let best = 0;
    values.forEach((v, i) => {
      if (Math.abs(v - target) < Math.abs(values[best] - target)) best = i;
    });
    return best;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLSpanElement>) => {
    onPointerDown?.(event);
    if (disabled || event.defaultPrevented || event.button > 0) return;
    const target = valueAtPointer(event);
    const index = nearestIndex(target);
    dragIndex.current = index;
    event.currentTarget.setPointerCapture(event.pointerId);
    const next = [...values];
    next[index] = bounded(index, target, values);
    commit(next, false);
    rootRef.current
      ?.querySelectorAll<HTMLElement>('[role="slider"]')
      [index]?.focus();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLSpanElement>) => {
    const index = dragIndex.current;
    if (index === null || disabled) return;
    const next = [...values];
    next[index] = bounded(index, valueAtPointer(event), values);
    if (next[index] !== values[index]) commit(next, false);
  };

  const endDrag = () => {
    if (dragIndex.current === null) return;
    dragIndex.current = null;
    onValueCommit?.(values);
  };

  const handleThumbKeyDown =
    (index: number) => (event: React.KeyboardEvent<HTMLSpanElement>) => {
      if (disabled) return;
      const rtl =
        dir === "rtl" ||
        (dir === undefined &&
          rootRef.current !== null &&
          getComputedStyle(rootRef.current).direction === "rtl");
      const nextValue = sliderKeyboardValue(
        values[index],
        event.key,
        min,
        max,
        step,
        rtl ? "rtl" : "ltr",
        orientation,
      );
      if (nextValue === null) return;
      event.preventDefault();
      const next = [...values];
      next[index] = bounded(index, nextValue, values);
      commit(next, true);
    };

  const percents = values.map((v) => sliderPercent(v, min, max));
  const rangeStart = values.length > 1 ? Math.min(...percents) : 0;
  const rangeEnd = Math.max(...percents, 0);

  return (
    <span
      ref={(node) => {
        rootRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref && typeof ref === "object") {
          (ref as { current: HTMLSpanElement | null }).current = node;
        }
      }}
      dir={dir}
      data-orientation={orientation}
      data-disabled={disabled ? "" : undefined}
      className={className}
      style={{ position: "relative", ...style }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      {...props}
    >
      <span
        data-slot="slider-track"
        data-orientation={orientation}
        data-disabled={disabled ? "" : undefined}
        className={trackClassName}
      >
        <span
          data-slot="slider-range"
          data-orientation={orientation}
          data-disabled={disabled ? "" : undefined}
          className={rangeClassName}
          style={
            orientation === "vertical"
              ? {
                  position: "absolute",
                  bottom: `${rangeStart}%`,
                  height: `${rangeEnd - rangeStart}%`,
                  width: "100%",
                }
              : {
                  position: "absolute",
                  insetInlineStart: `${rangeStart}%`,
                  width: `${rangeEnd - rangeStart}%`,
                  height: "100%",
                }
          }
        />
      </span>
      {values.map((v, index) => (
        <span
          key={index}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={ariaLabel}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={v}
          aria-orientation={orientation}
          aria-disabled={disabled || undefined}
          data-slot="slider-thumb"
          data-orientation={orientation}
          data-disabled={disabled ? "" : undefined}
          className={thumbClassName}
          style={
            orientation === "vertical"
              ? {
                  position: "absolute",
                  bottom: `${percents[index]}%`,
                  left: "50%",
                  translate: "-50% 50%",
                  touchAction: "none",
                }
              : {
                  position: "absolute",
                  insetInlineStart: `${percents[index]}%`,
                  top: "50%",
                  translate: "-50% -50%",
                  touchAction: "none",
                }
          }
          onKeyDown={handleThumbKeyDown(index)}
        />
      ))}
      {name
        ? values.map((v, index) => (
            <input
              key={index}
              type="hidden"
              name={values.length > 1 ? `${name}[]` : name}
              value={v}
              disabled={disabled}
            />
          ))
        : null}
    </span>
  );
}
