"use client";

// Owned command palette primitive (§54): Arabic-aware filtering,
// combobox/listbox semantics, keyboard navigation. Same surface the
// cmdk wrapper exposed: Command/Input/List/Empty/Group/Separator/Item.
import * as React from "react";
import {
  commandNextIndex,
  commandScore,
  normalizeSearchText,
} from "./nexus-core";
import { Slot } from "./nexus-primitives";

interface ItemRecord {
  id: string;
  value: string;
  keywords: string[];
  disabled: boolean;
  forceMount: boolean;
  groupId: string | null;
  onSelect?: (value: string) => void;
  node: HTMLElement | null;
}

interface CommandContextValue {
  search: string;
  setSearch: (v: string) => void;
  shouldFilter: boolean;
  filter?: (value: string, search: string, keywords?: string[]) => number;
  registerItem: (item: ItemRecord) => void;
  unregisterItem: (id: string) => void;
  registerGroup: (id: string) => void;
  unregisterGroup: (id: string) => void;
  visibleIds: Set<string>;
  visibleGroups: Set<string>;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  selectItem: (id: string) => void;
  move: (delta: number) => void;
  moveTo: (edge: "first" | "last") => void;
  listId: string;
  inputId: string;
  label?: string;
}

const CommandContext = React.createContext<CommandContextValue | null>(null);

function useCommand(): CommandContextValue {
  const ctx = React.useContext(CommandContext);
  if (!ctx) throw new Error("Command parts must be inside <Command>");
  return ctx;
}

const GroupContext = React.createContext<string | null>(null);

export interface CommandProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "onChange"> {
  value?: string;
  onValueChange?: (value: string) => void;
  filter?: (value: string, search: string, keywords?: string[]) => number;
  shouldFilter?: boolean;
  loop?: boolean;
  label?: string;
  disablePointerSelection?: boolean;
  vimBindings?: boolean;
}

export function CommandPrimitive({
  value,
  onValueChange,
  filter,
  shouldFilter = true,
  loop = true,
  label,
  disablePointerSelection = false,
  vimBindings = true,
  children,
  onKeyDown,
  ...props
}: CommandProps) {
  const [search, setSearch] = React.useState("");
  const [items, setItems] = React.useState<Map<string, ItemRecord>>(
    () => new Map(),
  );
  const [groups, setGroups] = React.useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedIdState] = React.useState<string | null>(null);
  const baseId = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const listId = `nexus-command-list-${baseId}`;
  const inputId = `nexus-command-input-${baseId}`;

  const ordered = React.useMemo(() => [...items.values()], [items]);
  const scoreOf = React.useCallback(
    (item: ItemRecord) => {
      if (!shouldFilter || !search) return 1;
      return filter
        ? filter(item.value, search, item.keywords)
        : commandScore(search, item.value, item.keywords);
    },
    [filter, search, shouldFilter],
  );
  const visible = React.useMemo(
    () => ordered.filter((i) => i.forceMount || scoreOf(i) > 0),
    [ordered, scoreOf],
  );
  const visibleIds = React.useMemo(
    () => new Set(visible.map((i) => i.id)),
    [visible],
  );
  const visibleGroups = React.useMemo(() => {
    const set = new Set<string>();
    for (const i of visible) if (i.groupId) set.add(i.groupId);
    return set;
  }, [visible]);
  const selectable = React.useMemo(
    () => visible.filter((i) => !i.disabled),
    [visible],
  );

  const setSelectedId = React.useCallback(
    (id: string | null) => {
      setSelectedIdState(id);
      if (id) {
        const item = items.get(id);
        if (item) onValueChange?.(item.value);
      }
    },
    [items, onValueChange],
  );

  // Controlled value names the selected item by its value.
  React.useEffect(() => {
    if (value === undefined) return;
    const match = selectable.find(
      (i) => normalizeSearchText(i.value) === normalizeSearchText(value),
    );
    if (match && match.id !== selectedId) setSelectedIdState(match.id);
  }, [value, selectable, selectedId]);

  // Keep selection on a visible item; first match wins after typing.
  React.useEffect(() => {
    if (!selectable.length) {
      if (selectedId !== null) setSelectedIdState(null);
      return;
    }
    if (!selectedId || !selectable.some((i) => i.id === selectedId)) {
      setSelectedIdState(selectable[0].id);
    }
  }, [selectable, selectedId]);

  React.useEffect(() => {
    if (!selectedId) return;
    items.get(selectedId)?.node?.scrollIntoView({ block: "nearest" });
  }, [selectedId, items]);

  const move = React.useCallback(
    (delta: number) => {
      const at = selectable.findIndex((i) => i.id === selectedId);
      const next = commandNextIndex(at, selectable.length, delta, loop);
      if (next >= 0) setSelectedId(selectable[next].id);
    },
    [selectable, selectedId, loop, setSelectedId],
  );

  const ctx: CommandContextValue = {
    search,
    setSearch,
    shouldFilter,
    filter,
    registerItem: (item) =>
      setItems((prev) => {
        const old = prev.get(item.id);
        if (
          old &&
          old.value === item.value &&
          old.disabled === item.disabled &&
          old.groupId === item.groupId &&
          old.onSelect === item.onSelect &&
          old.keywords.join(" ") === item.keywords.join(" ")
        )
          return prev;
        const next = new Map(prev);
        next.set(item.id, { ...item, node: old?.node ?? item.node });
        return next;
      }),
    unregisterItem: (id) =>
      setItems((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Map(prev);
        next.delete(id);
        return next;
      }),
    registerGroup: (id) =>
      setGroups((prev) => (prev.has(id) ? prev : new Set(prev).add(id))),
    unregisterGroup: (id) =>
      setGroups((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      }),
    visibleIds,
    visibleGroups,
    selectedId,
    setSelectedId: disablePointerSelection ? () => {} : setSelectedId,
    selectItem: (id) => {
      const item = items.get(id);
      if (item && !item.disabled) item.onSelect?.(item.value);
    },
    move,
    moveTo: (edge) => {
      const item =
        edge === "first" ? selectable[0] : selectable[selectable.length - 1];
      if (item) setSelectedId(item.id);
    },
    listId,
    inputId,
    label,
  };
  void groups;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    const key = e.key;
    if (key === "ArrowDown" || (e.ctrlKey && key === "n") ||
        (vimBindings && e.ctrlKey && key === "j")) {
      e.preventDefault();
      move(1);
    } else if (key === "ArrowUp" || (e.ctrlKey && key === "p") ||
        (vimBindings && e.ctrlKey && key === "k")) {
      e.preventDefault();
      move(-1);
    } else if (key === "Home") {
      e.preventDefault();
      ctx.moveTo("first");
    } else if (key === "End") {
      e.preventDefault();
      ctx.moveTo("last");
    } else if (key === "PageDown") {
      e.preventDefault();
      move(10);
    } else if (key === "PageUp") {
      e.preventDefault();
      move(-10);
    } else if (key === "Enter" && selectedId) {
      e.preventDefault();
      ctx.selectItem(selectedId);
    }
  };

  return (
    <CommandContext.Provider value={ctx}>
      <div
        data-nexus-command=""
        role="combobox"
        aria-expanded={true}
        aria-haspopup="listbox"
        aria-controls={listId}
        aria-label={label}
        onKeyDown={handleKeyDown}
        {...props}
      >
        {children}
      </div>
    </CommandContext.Provider>
  );
}

export interface CommandInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> {
  value?: string;
  onValueChange?: (value: string) => void;
}

export function CommandInputPrimitive({
  value,
  onValueChange,
  ...props
}: CommandInputProps) {
  const ctx = useCommand();
  const shown = value !== undefined ? value : ctx.search;
  React.useEffect(() => {
    if (value !== undefined && value !== ctx.search) ctx.setSearch(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      id={ctx.inputId}
      type="text"
      role="combobox"
      aria-expanded={true}
      aria-controls={ctx.listId}
      aria-autocomplete="list"
      aria-activedescendant={ctx.selectedId ?? undefined}
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      value={shown}
      onChange={(e) => {
        ctx.setSearch(e.target.value);
        onValueChange?.(e.target.value);
      }}
      {...props}
    />
  );
}

export function CommandListPrimitive({
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const ctx = useCommand();
  return (
    <div id={ctx.listId} role="listbox" aria-label={ctx.label} {...props}>
      {children}
    </div>
  );
}

export function CommandEmptyPrimitive({
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const ctx = useCommand();
  // Items register in effects, so before mount (SSR) the set is
  // empty; only a search with no visible item is truly empty.
  if (ctx.search === "" || ctx.visibleIds.size > 0) return null;
  return (
    <div role="presentation" {...props}>
      {children}
    </div>
  );
}

export interface CommandGroupProps
  extends React.HTMLAttributes<HTMLDivElement> {
  heading?: React.ReactNode;
  value?: string;
  forceMount?: boolean;
}

export function CommandGroupPrimitive({
  heading,
  value,
  forceMount = false,
  children,
  ...props
}: CommandGroupProps) {
  const ctx = useCommand();
  const rawId = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const groupId = value ?? `group-${rawId}`;
  const headingId = `${groupId}-heading`;
  React.useEffect(() => {
    ctx.registerGroup(groupId);
    return () => ctx.unregisterGroup(groupId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);
  const hidden = !forceMount && ctx.search !== "" && !ctx.visibleGroups.has(groupId);
  return (
    <GroupContext.Provider value={groupId}>
      <div
        role="group"
        aria-labelledby={heading ? headingId : undefined}
        hidden={hidden}
        {...props}
      >
        {heading ? (
          <div id={headingId} data-slot="command-group-heading" aria-hidden={true}>
            {heading}
          </div>
        ) : null}
        {children}
      </div>
    </GroupContext.Provider>
  );
}

export function CommandSeparatorPrimitive({
  alwaysRender = false,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { alwaysRender?: boolean }) {
  const ctx = useCommand();
  if (!alwaysRender && ctx.search !== "") return null;
  return <div role="separator" {...props} />;
}

export interface CommandItemProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "onSelect"> {
  value?: string;
  keywords?: string[];
  disabled?: boolean;
  onSelect?: (value: string) => void;
  forceMount?: boolean;
  asChild?: boolean;
}

export function CommandItemPrimitive({
  value,
  keywords = [],
  disabled = false,
  onSelect,
  forceMount = false,
  asChild = false,
  children,
  ...props
}: CommandItemProps) {
  const ctx = useCommand();
  const groupId = React.useContext(GroupContext);
  const rawId = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const id = `nexus-command-item-${rawId}`;
  const ref = React.useRef<HTMLElement | null>(null);
  const [text, setText] = React.useState("");
  const itemValue = value ?? text;

  React.useEffect(() => {
    setText(ref.current?.textContent?.trim() ?? "");
  }, [children]);

  React.useEffect(() => {
    ctx.registerItem({
      id,
      value: itemValue,
      keywords,
      disabled,
      forceMount,
      groupId,
      onSelect,
      node: ref.current,
    });
    return () => ctx.unregisterItem(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, itemValue, disabled, forceMount, groupId, onSelect, keywords.join(" ")]);

  const visible = forceMount || ctx.visibleIds.has(id) || ctx.search === "";
  if (!visible) return null;
  const selected = ctx.selectedId === id;
  const common = {
    id,
    role: "option" as const,
    "aria-selected": selected,
    "aria-disabled": disabled || undefined,
    "data-selected": selected,
    "data-disabled": disabled || undefined,
    "data-value": itemValue,
    onMouseMove: () => {
      if (!disabled && !selected) ctx.setSelectedId(id);
    },
    onClick: () => ctx.selectItem(id),
    ...props,
  };
  if (asChild) {
    return (
      <Slot ref={ref as React.Ref<HTMLElement>} {...common}>
        {children}
      </Slot>
    );
  }
  return (
    <div ref={ref as React.Ref<HTMLDivElement>} {...common}>
      {children}
    </div>
  );
}
