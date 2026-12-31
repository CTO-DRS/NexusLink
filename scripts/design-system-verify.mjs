// §54 design-system verify: owned primitives core logic, migrated
// wrappers free of Radix, removed deps, a11y/RTL markers, syntax.
import { readFileSync, readdirSync } from "node:fs";
import {
  accordionIsOpen,
  commandNextIndex,
  commandScore,
  dismissToast,
  normalizeSearchText,
  toastDurationFor,
  upsertToast,
  accordionKeyboardIndex,
  accordionNextValue,
  ariaChecked,
  checkedDataState,
  dialogDismisses,
  dialogInitialFocusIndex,
  dialogTrapIndex,
  menuNextIndex,
  menuTypeaheadIndex,
  mergeSlotProps,
  nextChecked,
  overlayPlacement,
  progressDataState,
  progressPercent,
  scrollOffsetFromThumb,
  scrollThumbGeometry,
  separatorAttrs,
  submenuSide,
  sliderKeyboardValue,
  sliderPercent,
  sliderSnap,
  sliderValueFromRatio,
  tabsNextIndex,
  toastLiveAttrs,
  toastRemainingMs,
  toastSwipeDismisses,
  tooltipPlacement,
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

// Tabs keyboard model: arrows follow direction, Home/End, loop
check("tabs right ltr", tabsNextIndex(0, 3, "ArrowRight", "ltr") === 1);
check("tabs left rtl advances", tabsNextIndex(0, 3, "ArrowLeft", "rtl") === 1);
check("tabs right rtl retreats", tabsNextIndex(1, 3, "ArrowRight", "rtl") === 0);
check("tabs loop wrap", tabsNextIndex(2, 3, "ArrowRight", "ltr") === 0);
check("tabs no-loop clamp", tabsNextIndex(2, 3, "ArrowRight", "ltr", "horizontal", false) === 2);
check("tabs home", tabsNextIndex(2, 3, "Home") === 0);
check("tabs end", tabsNextIndex(0, 3, "End") === 2);
check("tabs vertical down", tabsNextIndex(0, 3, "ArrowDown", "ltr", "vertical") === 1);
check("tabs vertical ignores right", tabsNextIndex(0, 3, "ArrowRight", "ltr", "vertical") === null);
check("tabs other key null", tabsNextIndex(0, 3, "Enter") === null);

// Slider value model: snap/clamp, ratio, keyboard incl. RTL
check("slider snap step", sliderSnap(0.74, 0.5, 2.6, 0.1) === 0.7);
check("slider snap clamp", sliderSnap(999, 0, 100, 5) === 100);
check("slider snap negative range", sliderSnap(-62.4, -85, -45, 1) === -62);
check("slider percent", sliderPercent(25, 0, 100) === 25);
check("slider ratio mid", sliderValueFromRatio(0.5, 0, 100, 5) === 50);
check("slider ratio inverted", sliderValueFromRatio(0, 0, 100, 1, true) === 100);
check("slider key right ltr", sliderKeyboardValue(50, "ArrowRight", 0, 100, 5) === 55);
check("slider key right rtl", sliderKeyboardValue(50, "ArrowRight", 0, 100, 5, "rtl") === 45);
check("slider key pageup", sliderKeyboardValue(50, "PageUp", 0, 100, 5) === 100);
check("slider key home", sliderKeyboardValue(50, "Home", 5, 100, 5) === 5);
check("slider key end", sliderKeyboardValue(50, "End", 5, 100, 5) === 100);
check("slider key other null", sliderKeyboardValue(50, "a", 0, 100, 5) === null);

// Tooltip placement: preferred side, flip, clamp, RTL align
const vp = { width: 800, height: 600 };
const trig = { x: 400, y: 300, width: 40, height: 20 };
const body = { width: 100, height: 30 };
const top = tooltipPlacement(trig, body, "top", 4, "center", vp);
check("tooltip top centered", top.side === "top" && top.x === 370 && top.y === 266);
const flipped = tooltipPlacement({ ...trig, y: 10 }, body, "top", 4, "center", vp);
check("tooltip flips to bottom", flipped.side === "bottom" && flipped.y === 34);
const clamped = tooltipPlacement({ ...trig, x: 780 }, body, "top", 4, "center", vp);
check("tooltip clamped in viewport", clamped.x === 800 - 100 - 8);
const rtlStart = tooltipPlacement(trig, body, "top", 4, "start", vp, 8, "rtl");
check("tooltip rtl start is physical end", rtlStart.x === 340);
const left = tooltipPlacement(trig, body, "left", 6, "center", vp);
check("tooltip left side", left.side === "left" && left.x === 294);

// Dialog trap + dismissal model
check("trap forward", dialogTrapIndex(3, 0) === 1);
check("trap wraps end", dialogTrapIndex(3, 2) === 0);
check("trap shift wraps start", dialogTrapIndex(3, 0, true) === 2);
check("trap enters first", dialogTrapIndex(3, -1) === 0);
check("trap shift enters last", dialogTrapIndex(3, -1, true) === 2);
check("trap empty", dialogTrapIndex(0, -1) === -1);
check("dialog outside dismisses", dialogDismisses("outside", false) === true);
check("alert outside refused", dialogDismisses("outside", true) === false);
check("alert escape dismisses", dialogDismisses("escape", true) === true);
check("close dismisses", dialogDismisses("close", true) === true);
check("alert focuses cancel", dialogInitialFocusIndex(true, 2, 3) === 2);
check("dialog focuses first", dialogInitialFocusIndex(false, 2, 3) === 0);
check("alert no cancel focuses first", dialogInitialFocusIndex(true, -1, 3) === 0);
check("no focusable focuses container", dialogInitialFocusIndex(true, -1, 0) === -1);

// Menu/listbox keyboard model: wrap, skip disabled, Home/End/Page
const dis = [false, true, false, false];
check("menu down skips disabled", menuNextIndex(0, dis, "ArrowDown") === 2);
check("menu up wraps", menuNextIndex(0, dis, "ArrowUp") === 3);
check("menu down wraps", menuNextIndex(3, dis, "ArrowDown") === 0);
check("menu home first enabled", menuNextIndex(3, dis, "Home") === 0);
check("menu end last enabled", menuNextIndex(0, dis, "End") === 3);
check("menu home skips disabled head", menuNextIndex(2, [true, false], "Home") === 1);
check("menu page down jumps ten", menuNextIndex(0, Array(20).fill(false), "PageDown") === 10);
check("menu page up jumps ten", menuNextIndex(15, Array(20).fill(false), "PageUp") === 5);
check("menu all disabled null", menuNextIndex(0, [true, true], "ArrowDown") === null);
check("menu other key null", menuNextIndex(0, dis, "Enter") === null);

// Typeahead: prefix, wrap, disabled skip, repeated char cycles
const labels = ["نسخ", "نقل", "حذف", "نسخ إلى"];
const noneDis = [false, false, false, false];
check("typeahead prefix", menuTypeaheadIndex(labels, noneDis, "نق", 0) === 1);
check("typeahead single advances", menuTypeaheadIndex(labels, noneDis, "ن", 0) === 1);
check("typeahead wraps", menuTypeaheadIndex(labels, noneDis, "ن", 3) === 0);
check("typeahead repeated cycles", menuTypeaheadIndex(labels, noneDis, "نن", 1) === 3);
check("typeahead skips disabled", menuTypeaheadIndex(labels, [false, true, false, false], "ن", 0) === 3);
check("typeahead no match", menuTypeaheadIndex(labels, noneDis, "ز", 0) === -1);
check("typeahead case-insensitive", menuTypeaheadIndex(["Alpha", "beta"], [false, false], "B", 0) === 1);

// Overlay placement: flip, clamp, RTL align, submenu side
const ov = overlayPlacement(trig, body, "bottom", 4, "start", vp);
check("overlay bottom start", ov.side === "bottom" && ov.x === 400 && ov.y === 324);
const ovFlip = overlayPlacement({ ...trig, y: 580 }, body, "bottom", 4, "start", vp);
check("overlay flips to top", ovFlip.side === "top" && ovFlip.y === 546);
const ovRtl = overlayPlacement(trig, body, "bottom", 4, "end", vp, 8, "rtl");
check("overlay rtl end is physical start", ovRtl.x === 400);
const ovClamp = overlayPlacement({ ...trig, x: 790 }, body, "bottom", 4, "start", vp);
check("overlay clamped in viewport", ovClamp.x === 800 - 100 - 8);
const ovNoAvoid = overlayPlacement({ ...trig, y: 580 }, body, "bottom", 4, "start", vp, 8, "ltr", false);
check("overlay no-avoid keeps side clamped", ovNoAvoid.side === "bottom" && ovNoAvoid.y === 600 - 30 - 8);
check("submenu side ltr", submenuSide("ltr") === "right");
check("submenu side rtl", submenuSide("rtl") === "left");


// Disclosure model: single/multiple/collapsible + header keyboard
check("accordion single opens", accordionNextValue("", "a", "single") === "a");
check("accordion single switches", accordionNextValue("a", "b", "single") === "b");
check("accordion single stays", accordionNextValue("a", "a", "single") === "a");
check("accordion collapsible closes", accordionNextValue("a", "a", "single", true) === "");
check("accordion multiple adds", JSON.stringify(accordionNextValue(["a"], "b", "multiple")) === '["a","b"]');
check("accordion multiple removes", JSON.stringify(accordionNextValue(["a", "b"], "a", "multiple")) === '["b"]');
check("accordion is open", accordionIsOpen(["a"], "a") && !accordionIsOpen("b", "a"));
check("accordion key down", accordionKeyboardIndex(0, 3, "ArrowDown") === 1);
check("accordion key down clamps", accordionKeyboardIndex(2, 3, "ArrowDown") === 2);
check("accordion key up", accordionKeyboardIndex(2, 3, "ArrowUp") === 1);
check("accordion key home", accordionKeyboardIndex(2, 3, "Home") === 0);
check("accordion key end", accordionKeyboardIndex(0, 3, "End") === 2);
check("accordion key other null", accordionKeyboardIndex(0, 3, "Enter") === null);

// Scroll thumb geometry: fit, size, offset, min thumb, drag inverse
check("scroll fits no bar", scrollThumbGeometry(100, 80, 0).scrollable === false);
const thumbMid = scrollThumbGeometry(100, 400, 150);
check("scroll thumb size", thumbMid.sizeRatio === 0.25);
check("scroll thumb offset mid", thumbMid.offsetRatio === 0.375);
check("scroll thumb offset end", scrollThumbGeometry(100, 400, 300).offsetRatio === 0.75);
check("scroll thumb min size", scrollThumbGeometry(10, 10000, 0).sizeRatio === 0.08);
check("scroll drag to end", scrollOffsetFromThumb(1, 100, 400) === 300);
check("scroll drag to start", scrollOffsetFromThumb(0, 100, 400) === 0);
check("scroll drag middle", scrollOffsetFromThumb(0.5, 100, 400) === 150);
check("scroll drag fits zero", scrollOffsetFromThumb(0.5, 100, 80) === 0);

// Toast model: swipe direction/threshold/RTL, timer, live attrs
check("toast swipe right dismisses", toastSwipeDismisses(60, 0, "right", 50) === true);
check("toast swipe short cancels", toastSwipeDismisses(30, 0, "right", 50) === false);
check("toast swipe left dismisses", toastSwipeDismisses(-60, 0, "left", 50) === true);
check("toast swipe rtl flips sign", toastSwipeDismisses(-60, 0, "right", 50, "rtl") === true);
check("toast swipe down", toastSwipeDismisses(0, 60, "down", 50) === true);
check("toast remaining", toastRemainingMs(5000, 2000) === 3000);
check("toast remaining floor", toastRemainingMs(5000, 9000) === 0);
check("toast remaining infinite", toastRemainingMs(Number.POSITIVE_INFINITY, 9000) === Number.POSITIVE_INFINITY);
check("toast foreground assertive", toastLiveAttrs("foreground")["aria-live"] === "assertive");
check("toast background polite", toastLiveAttrs("background").role === "status");

// Migrated wrappers: no Radix import, owned primitive used
// Command search: Arabic normalization and scoring
check("norm hamza", normalizeSearchText("الإعدادات") === "الاعدادات");
check("norm teh", normalizeSearchText("الحماية") === "الحمايه");
check("norm diacritics", normalizeSearchText("الأَمَان") === "الامان");
check("norm digits", normalizeSearchText("٣ ملفات") === "3 ملفات");
check("score empty", commandScore("", "الملفات") === 1);
check("score exact arabic", commandScore("الاعدادات", "الإعدادات") === 1);
check("score prefix", commandScore("ملف", "الملفات") > 0);
check("score tokens any order", commandScore("قفل التطبيق", "التطبيق قفل") === 0.7);
check("score keywords", commandScore("backup", "النسخ", ["backup"]) > 0);
check("score no match", commandScore("xyz", "الملفات") === 0);
check("command next wraps", commandNextIndex(2, 3, 1, true) === 0);
check("command next clamps", commandNextIndex(2, 3, 1, false) === 2);
check("command next from none", commandNextIndex(-1, 3, -1, true) === 2);

// Sonner-style toast queue
check("loading stays", toastDurationFor("loading") === Infinity);
check("default duration", toastDurationFor("success") === 4000);
check("explicit duration", toastDurationFor("error", 9000) === 9000);
{
  let q = upsertToast([], { id: "a", type: "loading", title: "…" });
  q = upsertToast(q, { id: "a", type: "success", title: "تم" });
  check("upsert replaces by id", q.length === 1 && q[0].type === "success");
  q = upsertToast(q, { id: "b", type: "default" });
  q = upsertToast(q, { id: "c", type: "default" });
  q = upsertToast(q, { id: "d", type: "default" });
  check("queue capped at 3", q.length === 3 && q[0].id === "b");
  check("dismiss one", dismissToast(q, "c").length === 2);
  check("dismiss all", dismissToast(q).length === 0);
}

const migrated = [
  "button",
  "badge",
  "switch",
  "checkbox",
  "progress",
  "separator",
  "label",
  "tabs",
  "slider",
  "tooltip",
  "dialog",
  "alert-dialog",
  "select",
  "dropdown-menu",
  "context-menu",
  "popover",
  "scroll-area",
  "accordion",
  "collapsible",
  "toast",
  "command",
  "sonner",
];
for (const name of migrated) {
  const src = readFileSync(
    new URL(`../src/components/ui/${name}.tsx`, import.meta.url),
    "utf8",
  );
  check(`${name} no radix`, !src.includes("@radix-ui"));
  check(`${name} owned primitive`, src.includes("./nexus-"));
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
  "@radix-ui/react-tabs",
  "@radix-ui/react-slider",
  "@radix-ui/react-tooltip",
  "@radix-ui/react-dialog",
  "@radix-ui/react-alert-dialog",
  "@radix-ui/react-select",
  "@radix-ui/react-dropdown-menu",
  "@radix-ui/react-context-menu",
  "@radix-ui/react-popover",
  "@radix-ui/react-scroll-area",
  "@radix-ui/react-accordion",
  "@radix-ui/react-collapsible",
  "@radix-ui/react-toast",
]) {
  check(`dep removed ${dep}`, !(dep in pkg.dependencies));
}
check(
  "zero direct radix deps",
  !Object.keys(pkg.dependencies).some((d) => d.startsWith("@radix-ui/")),
);
check("unused vaul removed", !("vaul" in pkg.dependencies));
check("cmdk removed", !("cmdk" in pkg.dependencies));
check("sonner removed", !("sonner" in pkg.dependencies));
// Zero Radix/cmdk/sonner imports anywhere in src, and zero Radix
// anywhere in bun.lock (cmdk carried the last transitive copies)
const srcFiles = readdirSync(new URL("../src", import.meta.url), {
  recursive: true,
}).filter((f) => /\.(tsx?|jsx?)$/.test(String(f)));
let radixImports = 0;
for (const f of srcFiles) {
  const text = readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
  if (/from\s+["'](@radix-ui\/|cmdk["']|sonner["'])/.test(text)) radixImports++;
}
check("zero radix/cmdk/sonner imports in src", radixImports === 0);
const lock = readFileSync(new URL("../bun.lock", import.meta.url), "utf8");
check("zero radix in bun.lock", !lock.includes("@radix-ui/"));
check("zero cmdk/sonner in bun.lock", !/"(cmdk|sonner)":/.test(lock));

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
for (const [file, markers] of [
  ["nexus-tabs.tsx", ['role="tablist"', 'role="tab"', 'role="tabpanel"', "aria-selected", "aria-controls", "tabIndex: tabbable ? 0 : -1"]],
  ["nexus-slider.tsx", ['role="slider"', "aria-valuenow", "aria-valuemin", "aria-valuemax", "setPointerCapture", "insetInlineStart"]],
  ["nexus-tooltip.tsx", ['role="tooltip"', "aria-describedby", "createPortal", "Escape", "data-side"]],
  ["nexus-dialog.tsx", ['"alertdialog"', '"dialog"', "aria-modal", "aria-labelledby", "aria-describedby", "aria-haspopup", "aria-expanded", "createPortal", "Escape", "dialogTrapIndex", "data-nexus-dialog-cancel", 'document.body.style.overflow = "hidden"', '"aria-hidden"']],
  ["nexus-overlay.tsx", ["overlayPlacement", "useAnchoredPlacement", "useOutsideDismiss", "useScrollLock", "position: \"fixed\""]],
  ["nexus-popover.tsx", ['role="dialog"', "aria-haspopup", "aria-expanded", "aria-controls", "createPortal", "Escape", "dialogTrapIndex", "data-side"]],
  ["nexus-menu-shared.tsx", ['"menuitem"', '"menuitemcheckbox"', '"menuitemradio"', "aria-checked", "aria-haspopup", "menuNextIndex", "menuTypeaheadIndex", "data-nexus-menu-item"]],
  ["nexus-menu.tsx", ['role="menu"', "aria-haspopup", "aria-expanded", "createPortal", "submenuSide", "data-side"]],
  ["nexus-context-menu.tsx", ['role="menu"', "onContextMenu", "ContextMenu", "Shift", "createPortal", "data-side"]],
  ["nexus-select.tsx", ['role: "combobox"', 'role="listbox"', 'role="option"', "aria-selected", "aria-haspopup", "aria-expanded", "registerItem", "menuTypeaheadIndex", "createPortal"]],
  ["nexus-disclosure.tsx", ["aria-expanded", "aria-controls", 'role="region"', "aria-labelledby", "accordionKeyboardIndex", "accordionNextValue", "forceMount", "--nexus-accordion-content-height"]],
  ["nexus-scroll-area.tsx", ["scrollThumbGeometry", "scrollOffsetFromThumb", "setPointerCapture", "insetInlineEnd", "insetInlineStart", "scrollbarWidth", "ResizeObserver"]],
  ["nexus-command.tsx", ['role="combobox"', 'role="listbox"', '"option"', "aria-activedescendant", "aria-selected", "commandScore", "ArrowDown", "PageDown", "data-selected"]],
  ["nexus-sonner.tsx", ['"assertive"', '"polite"', "upsertToast", "toastSwipeDismisses", "Escape", "createPortal", "aria-live"]],
  ["nexus-toast.tsx", ['"F8"', "aria-live", "aria-atomic", "toastSwipeDismisses", "toastRemainingMs", "Escape", "data-swipe", "--nexus-toast-swipe-move-x", "data-nexus-toast-close"]],
]) {
  const src = readFileSync(
    new URL(`../src/components/ui/${file}`, import.meta.url),
    "utf8",
  );
  for (const marker of markers) check(`${file} marker ${marker}`, src.includes(marker));
  check(`${file} no radix`, !src.includes("@radix-ui"));
}
const switchSrc = readFileSync(
  new URL("../src/components/ui/switch.tsx", import.meta.url),
  "utf8",
);
check("switch RTL thumb", switchSrc.includes("rtl:data-[state=checked]"));
for (const [file, markers] of [
  ["select.tsx", ["pe-8 ps-2", "end-2", "--nexus-select-trigger-width"]],
  ["dropdown-menu.tsx", ["ps-8", "start-2", "ms-auto", "rtl:rotate-180"]],
  ["context-menu.tsx", ["ps-8", "start-2", "ms-auto", "rtl:rotate-180"]],
  ["popover.tsx", ["--nexus-popover-content-transform-origin"]],
  ["scroll-area.tsx", ["border-s", "thumbClassName"]],
  ["accordion.tsx", ["text-start"]],
  ["toast.tsx", ["sm:end-0", "pe-6", "end-1", "--nexus-toast-swipe-move-x", "rtl:data-[state=closed]:slide-out-to-left-full"]],
]) {
  const src = readFileSync(
    new URL(`../src/components/ui/${file}`, import.meta.url),
    "utf8",
  );
  for (const marker of markers) check(`${file} RTL marker ${marker}`, src.includes(marker));
}

// Syntax of every touched tsx/ts file via Bun transpiler
const transpiler = new Bun.Transpiler({ loader: "tsx" });
for (const rel of [
  ...migrated.map((n) => `src/components/ui/${n}.tsx`),
  "src/components/ui/nexus-primitives.tsx",
  "src/components/ui/nexus-tabs.tsx",
  "src/components/ui/nexus-slider.tsx",
  "src/components/ui/nexus-tooltip.tsx",
  "src/components/ui/nexus-dialog.tsx",
  "src/components/ui/nexus-overlay.tsx",
  "src/components/ui/nexus-popover.tsx",
  "src/components/ui/nexus-menu-shared.tsx",
  "src/components/ui/nexus-menu.tsx",
  "src/components/ui/nexus-context-menu.tsx",
  "src/components/ui/nexus-select.tsx",
  "src/components/ui/nexus-disclosure.tsx",
  "src/components/ui/nexus-scroll-area.tsx",
  "src/components/ui/nexus-toast.tsx",
  "src/components/ui/nexus-command.tsx",
  "src/components/ui/nexus-sonner.tsx",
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
