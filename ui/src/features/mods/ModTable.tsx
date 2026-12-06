import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { InstalledMod, Os } from "../../bindings";
import { iconUrl } from "../../lib/iconUrl";
import { canToggleMod, latestShown, modStatus, modTags, statusLabel, type DbIndex, type SortDirection, type SortKey } from "./modView";
import { formatDateTime } from "../../lib/format";
import { COLUMN_DEFS, type ColumnId } from "./columns";
import { TableHeader, useColumnLayout } from "../../components/TableHeader";
import { useLayoutPreference } from "../../components/SplitWorkspace";
import { Icon } from "../../components/Icon";
import { Switch } from "../../components/Switch";
import { usePointerDrag, type DragPoint } from "../../components/pointerDrag";
import { rowKey, shelfActiveState, shelfColor, type ShelfHeader, type ShelfRow } from "./shelves";

const HEADER_HEIGHT = 42;
const SHELF_HEIGHT = 40;

export type RowSize = "small" | "medium" | "large";
/** Row height and icon size (px) for each row size. */
export const ROW_SIZES: Record<RowSize, { row: number; icon: number; label: string }> = {
  small: { row: 52, icon: 32, label: "Small" },
  medium: { row: 68, icon: 48, label: "Medium" },
  large: { row: 88, icon: 66, label: "Large" },
};

/**
 * Large became the default row size in 3.0.6. The old default was saved automatically on first
 * run, so a saved old default most likely means the user never picked one: move it to Large once.
 * A size picked after this runs (the old default included) is kept.
 */
function migrateRowSizeDefault(key: string, oldDefault: RowSize) {
  try {
    const marker = `svsm-layout:${key}:default-large`;
    if (localStorage.getItem(marker)) return;
    const storageKey = `svsm-layout:${key}`;
    if (localStorage.getItem(storageKey) === JSON.stringify(oldDefault)) {
      localStorage.setItem(storageKey, JSON.stringify("large"));
    }
    localStorage.setItem(marker, "1");
  } catch {
    // Storage unavailable: the hook falls back to Large anyway.
  }
}

/** Row size of a list, saved under `key`, Large by default. */
export function useRowSizePreference(key: string, oldDefault: RowSize) {
  useState(() => migrateRowSizeDefault(key, oldDefault));
  return useLayoutPreference<RowSize>(key, "large");
}


interface Props {
  os: Os;
  mods: InstalledMod[];
  db: DbIndex;
  /** Installed mod keys currently being updated, with a short progress label. */
  progress: Map<string, string>;
  onUpdate: (mod: InstalledMod) => void;
  selected: Set<string>;
  onSelectionChange: (next: Set<string>) => void;
  sortKey: SortKey;
  sortDirection: SortDirection;
  onSort: (key: SortKey) => void;
  onToggleActive: (mod: InstalledMod) => void;
  onRowMenu: (event: MouseEvent<HTMLDivElement>, mod: InstalledMod) => void;
  busy: boolean;
  empty: ReactNode;
  rowSize: RowSize;
  /** Shelf layout (headers + mods). `mods` is then the mods shown, in this order. */
  shelves?: ShelfHandlers;
}

/** Shelf rows and what their headers and drags do. A `null` shelf id is "Other mods". */
export interface ShelfHandlers {
  rows: ShelfRow[];
  /** Shelf being renamed inline. */
  renaming: string | null;
  onStartRename: (id: string) => void;
  /** Inline rename finished: `null` = cancelled. */
  onRename: (id: string, name: string | null) => void;
  onToggleCollapsed: (header: ShelfHeader) => void;
  onSelect: (header: ShelfHeader, additive: boolean) => void;
  onSetActive: (mods: InstalledMod[], active: boolean) => void;
  onMenu: (event: MouseEvent<HTMLDivElement>, header: ShelfHeader) => void;
  /** Mods (by key) dropped on a shelf. */
  onDropMods: (keys: string[], shelfId: string | null) => void;
  /** A shelf header dropped in front of another (`null` = to the end). */
  onDropShelf: (id: string, before: string | null) => void;
}

/** What is being dragged: mods (by key) or one shelf (by id). */
type DragPayload = { kind: "mods" | "shelf"; keys: string[] };

/** Virtualized table: only visible rows are in the DOM, which keeps WebKitGTK fast. */
export function ModTable(props: Props) {
  const { mods, selected, onSelectionChange, shelves } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const size = ROW_SIZES[props.rowSize] ?? ROW_SIZES.large;
  const rowHeight = size.row;
  const rows: ShelfRow[] = shelves?.rows ?? mods.map((mod) => ({ kind: "mod", mod, shelfId: null }));
  const colorOfShelf = new Map(rows.flatMap((row) => (row.kind === "shelf" && row.shelf ? [[row.shelf.id, shelfColor(row.shelf)] as const] : [])));
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  // A new key function whenever the rows change makes the virtualizer re-read row heights.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const getItemKey = useCallback((i: number) => (rowsRef.current[i] ? rowKey(rowsRef.current[i]) : i), [rows]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rowsRef.current[i]?.kind === "shelf" ? SHELF_HEIGHT : rowHeight),
    getItemKey,
    scrollMargin: HEADER_HEIGHT,
    overscan: 12,
  });

  useEffect(() => virtualizer.measure(), [rowHeight, virtualizer]);

  // Bring a shelf being renamed (e.g. just made) into view.
  const renaming = shelves?.renaming ?? null;
  useEffect(() => {
    if (!renaming) return;
    const index = rowsRef.current.findIndex((r) => r.kind === "shelf" && r.shelf?.id === renaming);
    if (index >= 0) virtualizer.scrollToIndex(index, { align: "auto" });
  }, [renaming, virtualizer]);

  // --- Dragging mods onto shelves, and shelves into a new order ---------------------------------
  // `""` = "Other mods", `undefined` = not over a drop target.
  const [dropTarget, setDropTarget] = useState<string | undefined>(undefined);
  const autoScroll = useRef({ speed: 0, frame: 0, point: { x: 0, y: 0 }, payload: null as DragPayload | null });
  const findTarget = (p: DragPoint, payload: DragPayload) => {
    const el = document.elementFromPoint(p.x, p.y)?.closest<HTMLElement>(payload.kind === "mods" ? "[data-drop-shelf]" : "[data-shelf-header]");
    return el ? (el.dataset.dropShelf ?? el.dataset.shelfHeader) : undefined;
  };
  const stopScroll = () => {
    const a = autoScroll.current;
    if (a.frame) cancelAnimationFrame(a.frame);
    a.frame = 0;
    a.speed = 0;
  };
  const scrollTick = () => {
    const a = autoScroll.current;
    const el = scrollRef.current;
    if (!el || a.speed === 0 || !a.payload) {
      a.frame = 0;
      return;
    }
    el.scrollTop += a.speed;
    setDropTarget(findTarget(a.point, a.payload));
    a.frame = requestAnimationFrame(scrollTick);
  };
  const pointerDrag = usePointerDrag<DragPayload>({
    onMove: (p, payload) => {
      setDropTarget(findTarget(p, payload));
      const a = autoScroll.current;
      a.point = p;
      a.payload = payload;
      const rect = scrollRef.current?.getBoundingClientRect();
      const edge = 48;
      const top = rect ? rect.top + HEADER_HEIGHT + edge : 0;
      a.speed = !rect ? 0 : p.y < top ? -Math.ceil((top - p.y) / 4) : p.y > rect.bottom - edge ? Math.ceil((p.y - rect.bottom + edge) / 4) : 0;
      if (a.speed !== 0 && !a.frame) a.frame = requestAnimationFrame(scrollTick);
    },
    onDrop: (p, payload) => {
      const target = findTarget(p, payload);
      if (!shelves || target === undefined) return;
      const id = target === "" ? null : target;
      if (payload.kind === "mods") shelves.onDropMods(payload.keys, id);
      else if (payload.keys[0] !== id) shelves.onDropShelf(payload.keys[0], id);
    },
    onEnd: () => {
      stopScroll();
      setDropTarget(undefined);
    },
  });
  useEffect(() => stopScroll, []);
  const startDrag = (e: PointerEvent, payload: DragPayload, label: string) => {
    if (!shelves || (e.target as HTMLElement).closest("button[role=switch], .update-pill, input, .shelf-chevron")) return;
    pointerDrag.begin(e, payload, <><Icon name={payload.kind === "shelf" ? "lists" : "library"} size={16} /><span>{label}</span></>);
  };
  const draggingShelf = pointerDrag.dragging?.kind === "shelf" ? pointerDrag.dragging.keys[0] : null;

  const table = useColumnLayout<ColumnId, SortKey>("installed-columns", COLUMN_DEFS, "name");
  const { columns, grid } = table;

  const cell = (id: ColumnId, mod: InstalledMod): ReactNode => {
    switch (id) {
      case "active":
        return (
          <div key={id} className="cell col-active" role="gridcell">
            <Switch
              label={`${mod.isActive ? "Disable" : "Enable"} ${mod.name}`}
              checked={mod.isActive}
              disabled={props.busy || !canToggleMod(mod)}
              onClick={(e) => e.stopPropagation()}
              onChange={() => props.onToggleActive(mod)}
            />
          </div>
        );
      case "name":
        return (
          <div key={id} className="cell col-name" role="gridcell" title={mod.sourcePath}>
            <button type="button" className="mod-name-button" aria-haspopup="menu">
              {mod.iconKey ? (
                <img className="mod-icon" src={iconUrl(props.os, mod.iconKey)} alt="" loading="lazy" />
              ) : (
                <span className="mod-icon placeholder" aria-hidden>
                  {mod.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="mod-name">
                <span className="mod-title">{mod.name}</span>
                <span className="mod-id">{mod.modId}</span>
              </span>
            </button>
          </div>
        );
      case "version":
        return <div key={id} className="cell col-version" role="gridcell">{mod.version ?? "—"}</div>;
      case "latest":
        return <LatestCell key={id} mod={mod} db={props.db} progress={props.progress.get(mod.key)} busy={props.busy} onUpdate={props.onUpdate} />;
      case "authors":
        return (
          <div key={id} className="cell col-authors" role="gridcell" title={mod.authors.join(", ")}>
            {mod.authors.join(", ")}
          </div>
        );
      case "tags":
        return <TagsCell key={id} tags={modTags(props.db, mod)} />;
      case "side":
        return <div key={id} className="cell col-side" role="gridcell">{mod.side ?? ""}</div>;
      case "modified":
        return (
          <div key={id} className="cell col-modified" role="gridcell" title={mod.modifiedMs != null ? new Date(mod.modifiedMs).toLocaleString() : undefined}>
            {formatDateTime(mod.modifiedMs)}
          </div>
        );
      case "status":
        return (
          <div key={id} className="cell col-status" role="gridcell" title={mod.error ?? mod.loadError ?? undefined}>
            <span className="mod-status">{statusLabel(mod)}</span>
          </div>
        );
    }
  };

  const onRowClick = (e: React.MouseEvent, mod: InstalledMod) => {
    if (pointerDrag.endedDrag()) return;
    const multi = e.ctrlKey || e.metaKey;
    if (e.shiftKey && anchor.current) {
      const from = mods.findIndex((m) => m.key === anchor.current);
      const to = mods.findIndex((m) => m.key === mod.key);
      if (from >= 0 && to >= 0) {
        const [a, b] = from < to ? [from, to] : [to, from];
        const range = mods.slice(a, b + 1).map((m) => m.key);
        onSelectionChange(new Set(multi ? [...selected, ...range] : range));
        return;
      }
    }
    anchor.current = mod.key;
    if (multi) {
      const next = new Set(selected);
      if (next.has(mod.key)) next.delete(mod.key);
      else next.add(mod.key);
      onSelectionChange(next);
    } else {
      onSelectionChange(new Set([mod.key]));
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onSelectionChange(new Set());
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      onSelectionChange(new Set(mods.map((m) => m.key)));
    }
  };

  return (
    <div className={`mod-table rows-${props.rowSize}${shelves ? " has-shelves" : ""}${table.resizing ? " resizing" : ""}`} style={{ "--mod-icon-size": `${size.icon}px`, "--table-columns": grid.template, "--table-min-width": `${grid.minWidth}px` } as CSSProperties} role="grid" aria-label="Installed mods" aria-rowcount={rows.length + 1} tabIndex={0} onKeyDown={onKeyDown}>
      <div className="mod-scroll" ref={scrollRef}>
        <TableHeader table={table} sortKey={props.sortKey} sortDirection={props.sortDirection} onSort={props.onSort} height={HEADER_HEIGHT} />
        {rows.length === 0 ? (
          props.empty
        ) : (
          <div className="mod-table-body" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index];
              if (!row) return null;
              const style: CSSProperties = { position: "absolute", top: 0, left: 0, right: 0, height: item.size, transform: `translateY(${item.start - HEADER_HEIGHT}px)` };
              if (row.kind === "shelf") {
                const id = row.shelf?.id ?? "";
                return (
                  <ShelfHeaderRow
                    key={`s:${id}`}
                    header={row}
                    style={style}
                    index={item.index}
                    busy={props.busy}
                    handlers={shelves!}
                    selected={row.mods.length > 0 && row.mods.every((m) => selected.has(m.key))}
                    dropTarget={dropTarget === id}
                    dragging={draggingShelf === id}
                    onPointerDown={(e) => row.shelf && shelves?.renaming !== row.shelf.id && startDrag(e, { kind: "shelf", keys: [row.shelf.id] }, row.shelf.name)}
                    endedDrag={pointerDrag.endedDrag}
                  />
                );
              }
              const mod = row.mod;
              const status = modStatus(mod);
              const isSelected = selected.has(mod.key);
              const shelfId = row.shelfId ?? "";
              const color = row.shelfId ? colorOfShelf.get(row.shelfId) : null;
              return (
                <div
                  key={mod.key}
                  role="row"
                  aria-rowindex={item.index + 2}
                  aria-selected={isSelected}
                  data-drop-shelf={shelves ? shelfId : undefined}
                  className={`mod-row status-${status}${isSelected ? " selected" : ""}${shelves && dropTarget === shelfId ? " drop-target" : ""}${shelves ? " on-shelf" : ""}${color ? " shelf-colored" : ""}`}
                  style={color ? { ...style, "--shelf-color": color } as CSSProperties : style}
                  onClick={(e) => onRowClick(e, mod)}
                  onPointerDown={(e) => {
                    const keys = isSelected ? mods.filter((m) => selected.has(m.key)).map((m) => m.key) : [mod.key];
                    startDrag(e, { kind: "mods", keys }, keys.length === 1 ? mod.name : `${keys.length} mods`);
                  }}
                  onContextMenu={(e) => {
                    if (!isSelected) {
                      anchor.current = mod.key;
                      onSelectionChange(new Set([mod.key]));
                    }
                    props.onRowMenu(e, mod);
                  }}
                >
                  {columns.map((c) => cell(c.id, mod))}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {pointerDrag.overlay}
    </div>
  );
}

function ShelfHeaderRow({ header, style, index, busy, handlers, selected, dropTarget, dragging, onPointerDown, endedDrag }: {
  header: ShelfHeader;
  style: CSSProperties;
  index: number;
  busy: boolean;
  handlers: ShelfHandlers;
  selected: boolean;
  dropTarget: boolean;
  dragging: boolean;
  onPointerDown: (e: PointerEvent) => void;
  endedDrag: () => boolean;
}) {
  const { shelf, installed, mods, collapsed } = header;
  const id = shelf?.id ?? "";
  const name = shelf?.name ?? "Other mods";
  const renaming = !!shelf && handlers.renaming === shelf.id;
  const state = shelfActiveState(installed);
  const enabled = installed.filter((m) => m.isActive).length;
  const disabled = installed.length - enabled;
  const color = shelfColor(shelf);
  const filtered = mods.length < installed.length;
  const summary = installed.length === 0
    ? "Empty shelf"
    : `${filtered ? `${mods.length} of ${installed.length} shown` : `${installed.length} ${installed.length === 1 ? "mod" : "mods"}`}, ${disabled === 0 ? "all enabled" : `${enabled} enabled`}`;
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      aria-expanded={!collapsed}
      aria-selected={selected}
      data-drop-shelf={id}
      data-shelf-header={id}
      className={`shelf-row${shelf ? "" : " shelf-other"}${selected ? " selected" : ""}${dropTarget ? " drop-target" : ""}${dragging ? " dragging" : ""}${color ? " shelf-colored" : ""}`}
      style={color ? { ...style, "--shelf-color": color } as CSSProperties : style}
      onPointerDown={onPointerDown}
      onClick={(e) => {
        if (endedDrag() || renaming) return;
        handlers.onSelect(header, e.ctrlKey || e.metaKey);
      }}
      onDoubleClick={() => shelf && handlers.onStartRename(shelf.id)}
      onContextMenu={(e) => handlers.onMenu(e, header)}
    >
      <button
        type="button"
        className="shelf-chevron ghost"
        aria-label={`${collapsed ? "Expand" : "Collapse"} ${name}`}
        onClick={(e) => {
          e.stopPropagation();
          handlers.onToggleCollapsed(header);
        }}
      >
        <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={16} />
      </button>
      {state.toggleable.length > 0 ? (
        <span className={`shelf-switch${state.mixed ? " mixed" : ""}`} title={state.mixed ? "Some enabled: click to enable all" : state.on ? "Disable all" : "Enable all"}>
          <Switch
            label={`${state.on ? "Disable" : "Enable"} all mods in ${name}`}
            checked={state.on}
            disabled={busy}
            onClick={(e) => e.stopPropagation()}
            onChange={() => handlers.onSetActive(state.toggleable, !state.on)}
          />
        </span>
      ) : <span className="shelf-switch" />}
      {renaming ? (
        <ShelfNameInput initial={name} onDone={(value) => handlers.onRename(shelf.id, value)} />
      ) : (
        <span className="shelf-name" title={shelf ? "Double-click to rename, drag to reorder" : undefined}>{name}</span>
      )}
      <span className="shelf-meta" title={summary}>
        <span className="shelf-count">{filtered ? `${mods.length} / ${installed.length}` : installed.length}</span>
        {installed.length > 0 && disabled > 0 && <span className="shelf-off">{disabled} disabled</span>}
      </span>
    </div>
  );
}

function ShelfNameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <input
      className="shelf-name-input"
      aria-label="Shelf name"
      value={value}
      autoFocus
      maxLength={80}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(value.trim() || null);
        if (e.key === "Escape") finish(null);
      }}
      onBlur={() => finish(value.trim() || null)}
    />
  );
}

function TagsCell({ tags }: { tags: string[] }) {
  const text = tags.join(", ");
  return (
    <div className="cell col-tags muted" role="gridcell" title={text || undefined}>
      {text}
    </div>
  );
}

function LatestCell(props: {
  mod: InstalledMod;
  db: DbIndex;
  progress: string | undefined;
  busy: boolean;
  onUpdate: (mod: InstalledMod) => void;
}) {
  const s = props.db.get(props.mod.key);
  if (props.progress) {
    return (
      <div className="cell col-latest" role="gridcell">
        <span className="muted">{props.progress}</span>
      </div>
    );
  }
  if (s?.update) {
    return (
      <div className="cell col-latest" role="gridcell">
        <button
          type="button"
          className={`update-pill${s.update.compatible ? "" : " warn"}`}
          title={`${s.update.message}. Click to update.`}
          disabled={props.busy}
          onClick={(e) => {
            e.stopPropagation();
            props.onUpdate(props.mod);
          }}
        >
          <Icon name="update" size={12} />{s.update.version}
        </button>
      </div>
    );
  }
  const shown = latestShown(s);
  return (
    <div
      className={`cell col-latest${s?.installedMayBeIncompatible ? " warn-text" : " muted"}`}
      role="gridcell"
      title={
        s?.installedMayBeIncompatible
          ? `The installed version is tagged for ${s.installedReleaseGameVersions.join(", ")}`
          : s?.skippedVersion
            ? `Skipping ${s.skippedVersion}`
            : undefined
      }
    >
      {shown ?? ""}
      {s?.skippedVersion && <span className="small"> (skipped)</span>}
    </div>
  );
}
