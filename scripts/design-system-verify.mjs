// §54 design-system verify: owned primitives core logic, migrated
// wrappers free of Radix, removed deps, a11y/RTL markers, syntax.
import { readFileSync } from "node:fs";
import {
  ariaChecked,
  checkedDataState,
  mergeSlotProps,
  nextChecked,
  progressDataState,
  progressPercent,
  separatorAttrs,
} from "../src/components/ui/nexus-core.ts";

let pass = 0;
let fail = 0;
function check(name, cond) {
  if (cond) pass++;
  else {
    fail++;
    console.error("FAIL", name);
  }
}

// Checked state machine
check("toggle off->on", nextChecked(false) === true);
check("toggle on->off", nextChecked(true) === false);
check("indeterminate->on", nextChecked("indeterminate") === true);
check("data-state checked", checkedDataState(true) === "checked");
check("data-state unchecked", checkedDataState(false) === "unchecked");
check(
  "data-state indeterminate",
  checkedDataState("indeterminate") === "indeterminate",
);
check("aria mixed", ariaChecked("indeterminate") === "mixed");
check("aria true", ariaChecked(true) === true);

// Progress percent/state, clamped, indeterminate on null/NaN
check("pct 25", progressPercent(25) === 25);
check("pct clamp high", progressPercent(250) === 100);
check("pct clamp low", progressPercent(-5) === 0);
check("pct max", progressPercent(1, 4) === 25);
check("pct null", progressPercent(null) === null);
check("pct NaN", progressPercent(Number.NaN) === null);
check("state loading", progressDataState(40) === "loading");
check("state complete", progressDataState(100) === "complete");
check("state indeterminate", progressDataState(null) === "indeterminate");

// Separator semantics
check(
  "decorative hidden",
  separatorAttrs("horizontal", true).role === "none" &&
    separatorAttrs("horizontal", true)["aria-hidden"] === true,
);
check(
  "semantic vertical",
  separatorAttrs("vertical", false).role === "separator" &&
    separatorAttrs("vertical", false)["aria-orientation"] === "vertical",
);

// Slot prop merging: child wins, class/style merge, handlers chain
const order = [];
const merged = mergeSlotProps(
  {
    className: "slot",
    style: { color: "red", margin: 1 },
    title: "slot",
    onClick: () => order.push("slot"),
  },
  {
    className: "child",
    style: { color: "blue" },
    onClick: () => order.push("child"),
  },
);
check("slot class merge", merged.className === "slot child");
check(
  "slot style merge child wins",
  merged.style.color === "blue" && merged.style.margin === 1,
);
check("slot plain prop kept", merged.title === "slot");
merged.onClick();
check("slot handler chain child-first", order.join(",") === "child,slot");

// Migrated wrappers: no Radix import, owned primitive used
const migrated = [
  "button",
  "badge",
  "switch",
  "checkbox",
  "progress",
  "separator",
  "label",
];
for (const name of migrated) {
  const src = readFileSync(
    new URL(`../src/components/ui/${name}.tsx`, import.meta.url),
    "utf8",
  );
  check(`${name} no radix`, !src.includes("@radix-ui"));
  check(`${name} owned primitive`, src.includes("./nexus-primitives"));
}

// Removed direct deps; unmigrated Radix stays
const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
for (const dep of [
  "@radix-ui/react-slot",
  "@radix-ui/react-switch",
  "@radix-ui/react-checkbox",
  "@radix-ui/react-progress",
  "@radix-ui/react-separator",
  "@radix-ui/react-label",
]) {
  check(`dep removed ${dep}`, !(dep in pkg.dependencies));
}
check(
  "unmigrated radix stays",
  "@radix-ui/react-dialog" in pkg.dependencies &&
    "@radix-ui/react-tabs" in pkg.dependencies,
);

// A11y + RTL markers in primitives/wrappers
const prim = readFileSync(
  new URL("../src/components/ui/nexus-primitives.tsx", import.meta.url),
  "utf8",
);
for (const marker of [
  'role="switch"',
  'role="checkbox"',
  'role="progressbar"',
  "aria-checked",
  "aria-valuenow",
  "insetInlineStart",
  'type={type ?? "button"}',
]) {
  check(`primitive marker ${marker}`, prim.includes(marker));
}
const switchSrc = readFileSync(
  new URL("../src/components/ui/switch.tsx", import.meta.url),
  "utf8",
);
check("switch RTL thumb", switchSrc.includes("rtl:data-[state=checked]"));

// Syntax of every touched tsx/ts file via Bun transpiler
const transpiler = new Bun.Transpiler({ loader: "tsx" });
for (const rel of [
  ...migrated.map((n) => `src/components/ui/${n}.tsx`),
  "src/components/ui/nexus-primitives.tsx",
  "src/components/ui/nexus-core.ts",
]) {
  const src = readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
  let ok = true;
  try {
    transpiler.transformSync(src);
  } catch {
    ok = false;
  }
  check(`syntax ${rel}`, ok);
}

console.log(`design-system-verify ${pass}/${pass + fail}`);
if (fail) process.exit(1);
