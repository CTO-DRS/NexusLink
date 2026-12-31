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
