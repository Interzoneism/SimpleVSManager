import { useMemo, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { TableHeader, useColumnLayout } from "../../components/TableHeader";
import { useLayoutPreference } from "../../components/SplitWorkspace";
import { formatAgo, formatDateTime } from "../../lib/format";
import type { TableColumnDef } from "../../lib/tableColumns";
import { ROW_SIZES, type RowSize } from "../mods/ModTable";
import { iconThemeClass, ModlistIcon } from "./ModlistIcon";
import { nextColumnSort, parseColumnSort, sortByColumn, type ModlistColumnSort, type ModlistSortFields } from "./modlistListView";

type ColumnId = ModlistColumnSort;

const COLUMNS: TableColumnDef<ColumnId, ModlistColumnSort>[] = [
  { id: "name", label: "Name", sort: "name", width: 240, min: 140, hideable: false, resizable: true },
  { id: "author", label: "Made by", sort: "author", width: 130, min: 60, hideable: true, resizable: true },
  { id: "mods", label: "Mods", sort: "mods", width: 70, min: 50, hideable: true, resizable: true },
  { id: "gameVersion", label: "Game version", sort: "gameVersion", width: 110, min: 60, hideable: true, resizable: true },
  { id: "followers", label: "Followers", sort: "followers", width: 100, min: 50, hideable: true, resizable: true },
  { id: "upvotes", label: "Upvotes", sort: "upvotes", width: 96, min: 50, hideable: true, resizable: true },
  { id: "updated", label: "Updated", sort: "updated", width: 130, min: 70, hideable: true, resizable: true },
];
const LOCAL_COLUMNS = COLUMNS.filter((c) => c.id !== "upvotes");
const HEADER_HEIGHT = 36;

/** One modlist as a list-view row. */
export interface ModlistListItem extends ModlistSortFields {
  key: string;
  icon: string | null;
  iconColor: string | null;
  kindIcon: IconName;
  /** Small second line under the name (revision, configs, downloads). */
  detail?: string;
  badges?: ReactNode;
  following?: boolean;
  published?: boolean;
  /** "Group of 3 lists" and the like, shown in the Made by column when there's no author. */
  authorFallback?: string;
  selected: boolean;
  rowRef?: Ref<HTMLDivElement>;
  onSelect: (event: MouseEvent<HTMLElement>) => void;
  onLoad?: () => void;
  onContextMenu: (event: MouseEvent<HTMLElement>) => void;
}

/** The list view's sort, saved under `key` ("" = the section's own order). */
export function useColumnSort(key: string) {
  const [saved, setSaved] = useLayoutPreference<string>(key, "");
  const { key: sortKey, direction } = parseColumnSort(saved);
  return { sortKey, direction, onSort: (k: ModlistColumnSort) => setSaved(nextColumnSort(saved, k)) };
}

/**
 * Modlists as a table like Installed mods: sortable, resizable columns (right-click the header to
 * pick them). Click selects, Ctrl+click adds, double-click or Enter loads, right-click for actions.
 */
export function ModlistTable({ items, label, layoutKey, sortKey, rowSize, online = false }: {
  items: ModlistListItem[];
  label: string;
  /** Saves the column layout and sort under this name. */
  layoutKey: string;
  sortKey: string;
  rowSize: RowSize;
  /** Community lists: adds the Upvotes column. */
  online?: boolean;
}) {
  const table = useColumnLayout<ColumnId, ModlistColumnSort>(layoutKey, online ? COLUMNS : LOCAL_COLUMNS, "name");
  const sort = useColumnSort(sortKey);
  const sorted = useMemo(() => sortByColumn(items, (i) => i, sort.sortKey, sort.direction), [items, sort.sortKey, sort.direction]);
  const size = ROW_SIZES[rowSize] ?? ROW_SIZES.small;
  const focusIndex = Math.max(0, sorted.findIndex((i) => i.selected));

  const onRowKey = (event: KeyboardEvent<HTMLDivElement>, item: ModlistListItem) => {
    if (event.key === "Enter" && item.onLoad) {
      event.preventDefault();
      if (!event.repeat) item.onLoad();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const next = (event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling) as HTMLElement | null;
    next?.focus();
    next?.click();
  };

  const cell = (id: ColumnId, item: ModlistListItem) => {
    switch (id) {
      case "name":
        return (
          <div key={id} className="cell col-name" role="gridcell">
            <span className="mod-name-button">
              <span className={`mod-icon modlist-row-icon${iconThemeClass(item.iconColor)}`} aria-hidden="true">
                <ModlistIcon icon={item.icon} fallback={item.kindIcon} />
              </span>
              <span className="mod-name">
                <span className="modlist-row-title">
                  <span className="mod-title" title={item.name}>{item.name}</span>
                  {item.published && <span className="modlist-row-mark" title="Published"><Icon name="published" size={13} /></span>}
                  {item.following && <span className="modlist-row-mark" title="Following"><Icon name="follow" size={13} /></span>}
                  {item.badges}
                </span>
                {item.detail && rowSize !== "small" && <span className="mod-id">{item.detail}</span>}
              </span>
            </span>
          </div>
        );
      case "author": {
        const v = item.author ?? item.authorFallback ?? "";
        return <div key={id} className={`cell col-author${item.author ? "" : " muted"}`} role="gridcell" title={v || undefined}>{v}</div>;
      }
      case "mods":
        return <div key={id} className="cell col-mods num" role="gridcell">{item.mods ?? "—"}</div>;
      case "gameVersion":
        return <div key={id} className={`cell col-gameVersion${item.gameVersion ? "" : " muted"}`} role="gridcell">{item.gameVersion ?? "Any"}</div>;
      case "followers":
        return <div key={id} className="cell col-followers num" role="gridcell">{item.followers ?? ""}</div>;
      case "upvotes":
        return <div key={id} className="cell col-upvotes num" role="gridcell">{item.upvotes ?? ""}</div>;
      case "updated":
        return (
          <div key={id} className="cell col-updated" role="gridcell" title={item.updatedMs ? formatDateTime(item.updatedMs) : undefined}>
            {item.updatedMs ? formatAgo(item.updatedMs) : ""}
          </div>
        );
    }
  };

  return (
    <div className={`mod-table modlist-table modlists-table rows-${rowSize}${table.resizing ? " resizing" : ""}`}
      role="grid" aria-label={label} aria-rowcount={items.length + 1}
      style={{ "--mod-icon-size": `${size.icon}px`, "--table-columns": table.grid.template, "--table-min-width": `${table.grid.minWidth}px` } as CSSProperties}>
      <div className="mod-scroll">
        <TableHeader table={table} sortKey={sort.sortKey} sortDirection={sort.direction} onSort={sort.onSort} height={HEADER_HEIGHT} />
        <div className="mod-table-body">
          {sorted.map((item, i) => (
            <div key={item.key} ref={item.rowRef} role="row" aria-rowindex={i + 2} aria-selected={item.selected}
              tabIndex={i === focusIndex ? 0 : -1}
              className={`mod-row${item.selected ? " selected" : ""}`}
              style={{ height: size.row }}
              onClick={item.onSelect}
              onDoubleClick={item.onLoad}
              onContextMenu={item.onContextMenu}
              onKeyDown={(e) => onRowKey(e, item)}>
              {table.columns.map((c) => cell(c.id, item))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Cards or list, for the Modlists page toolbar. */
export function ModlistViewToggle({ value, onChange }: { value: "cards" | "list"; onChange: (v: "cards" | "list") => void }) {
  return (
    <div className="segmented" role="group" aria-label="View">
      <button type="button" title="Card view" aria-label="Card view" aria-pressed={value === "cards"} onClick={() => onChange("cards")}>
        <Icon name="library" />
      </button>
      <button type="button" title="List view" aria-label="List view" aria-pressed={value === "list"} onClick={() => onChange("list")}>
        <Icon name="lists" />
      </button>
    </div>
  );
}
