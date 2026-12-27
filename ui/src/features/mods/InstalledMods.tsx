import { Modal } from "../modlists/Modal";
import { useMenuActions } from "../../components/pageActions";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import type { InstalledMod, Os, UpdateProgress } from "../../bindings";
import {
  useDeleteMods,
  useEnvironment,
  useSetModShelves,
  useModDb,
  useModlists,
  useMods,
  useModsChangedListener,
  useOpenModWebsite,
  useRefreshModDb,
  useRevealMod,
  useSetModsActive,
  useUpdateMods,
  useUpdateProgress,
} from "../../api";
import { formatAgo } from "../../lib/format";
import {
  bulkUpdateKeys,
  canToggleMod,
  filterMods,
  sortMods,
  summarize,
  type DbIndex,
  type SortDirection,
  type SortKey,
  type StatusFilter,
} from "./modView";
import { ModTable, ROW_SIZES, useRowSizePreference, type RowSize, type ShelfHandlers } from "./ModTable";
import {
  addShelf,
  buildShelfRows,
  deleteShelf,
  moveToShelf,
  newShelfId,
  nextShelfName,
  reorderShelf,
  SHELF_COLORS,
  shelfColor,
  shelfModId,
  updateShelf,
  type ShelfHeader,
} from "./shelves";
import { ModDetails } from "./ModDetails";
import { UpdateDialog } from "./UpdateDialog";
import { SaveModlistDialog } from "../modlists/SaveModlistDialog";
import { LoadModlistDialog } from "../modlists/LoadModlistDialog";
import { ModlistPicker } from "../modlists/ModlistPicker";
import { canQuickSwitch } from "../modlists/modlistView";
import { quickSwitchNotice, showQuickSwitchToast, useQuickSwitch } from "../modlists/quickSwitch";
import type { ModShelf, ModlistSummary } from "../../bindings";
import { Icon } from "../../components/Icon";
import { SplitWorkspace, useLayoutPreference } from "../../components/SplitWorkspace";
import { copyText, useContextMenu } from "../../components/ContextMenu";
import { toast, useErrorToast } from "../../components/Toast";
import { useDeleteKey } from "../../lib/deleteKey";

/** Short progress label for the table, from an UpdateProgress event. */
export function progressLabel(p: UpdateProgress): string | null {
  switch (p.stage) {
    case "queued":
      return "Waiting…";
    case "downloading":
      return p.percent != null ? `Downloading ${Math.round(p.percent)}%` : (p.message ?? "Downloading…");
    case "installing":
      return "Installing…";
    default:
      return null;
  }
}

/** The "Installed mods" screen: toolbar, virtualized table and details pane. */
export function InstalledMods({ os, enabled, onEditConfig, onBrowse }: {
  os: Os;
  enabled: boolean;
  onEditConfig?: (modId: string) => void;
  onBrowse: () => void;
}) {
  useModsChangedListener();
  const mods = useMods(enabled);
  const setActive = useSetModsActive();
  const deleteMods = useDeleteMods();
  const moddb = useModDb(mods.dataUpdatedAt);
  const refreshDb = useRefreshModDb();
  const updateMods = useUpdateMods();
  const reveal = useRevealMod();
  const website = useOpenModWebsite();
  const openMenu = useContextMenu();
  const env = useEnvironment();
  const saveShelves = useSetModShelves();
  const shelves = useMemo(() => env.data?.settings.modShelves ?? [], [env.data]);
  const [otherCollapsed, setOtherCollapsed] = useLayoutPreference<boolean>("installed-other-collapsed", false);
  const [renamingShelf, setRenamingShelf] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [rowSize, setRowSize] = useRowSizePreference("installed-row-size", "medium");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Snapshot of the mods in the update dialog (keys change when an update renames a file).
  const [dialogMods, setDialogMods] = useState<InstalledMod[] | null>(null);
  const [progress, setProgress] = useState<Map<string, string>>(new Map());
  const modlists = useModlists();
  const [savingModlist, setSavingModlist] = useState(false);
  const [loadingModlist, setLoadingModlist] = useState<ModlistSummary | null>(null);
  const [picking, setPicking] = useState(false);
  const quickSwitch = useQuickSwitch();
  const loadable = (modlists.data ?? []).filter((m) => m.kind !== "backup" && !m.error);

  // Check the Mod DB once per session, after the first scan.
  const checked = useRef(false);
  useEffect(() => {
    if (mods.isSuccess && !checked.current) {
      checked.current = true;
      refreshDb.mutate("refresh");
    }
  }, [mods.isSuccess, refreshDb]);

  const onProgress = useCallback((p: UpdateProgress) => {
    setProgress((prev) => {
      const next = new Map(prev);
      const label = progressLabel(p);
      if (label) next.set(p.key, label);
      else next.delete(p.key);
      return next;
    });
  }, []);
  useUpdateProgress(onProgress);

  const all = useMemo(() => mods.data?.mods ?? [], [mods.data]);
  const db: DbIndex = useMemo(
    () => new Map((moddb.data?.entries ?? []).map((e) => [e.key, e.summary])),
    [moddb.data],
  );
  const visible = useMemo(
    () => sortMods(filterMods(all, search, status, db), sortKey, sortDirection, db),
    [all, search, status, sortKey, sortDirection, db],
  );
  const layout = useMemo(
    () => buildShelfRows(all, visible, shelves, { filtering: search.trim() !== "" || status !== "all", expandAll: search.trim() !== "", otherCollapsed }),
    [all, visible, shelves, search, status, otherCollapsed],
  );
  const summary = useMemo(() => summarize(all), [all]);
  const updatable = useMemo(() => bulkUpdateKeys(all, db), [all, db]);
  const updateCount = all.filter((m) => db.get(m.key)?.update).length;
  const enabledCount = all.filter((m) => m.isActive).length;
  const selectedMods = all.filter((m) => selected.has(m.key));
  // Toggling doesn't lock the table: toggles are queued and shown right away.
  const busy = deleteMods.isPending || updateMods.isPending;
  const actionError = saveShelves.error ?? setActive.error ?? deleteMods.error ?? updateMods.error ?? reveal.error ?? website.error;
  useErrorToast(actionError);

  const onSort = (key: SortKey) => {
    if (key === sortKey) setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDirection("asc");
    }
  };

  const toggle = (targets: InstalledMod[], active: boolean) =>
    setActive.mutate({ keys: targets.map((m) => m.key), active });

  const remove = async (targets: InstalledMod[]) => {
    const what = targets.length === 1 ? `"${targets[0].name}"` : `${targets.length} mods`;
    const ok = await ask(`Move ${what} to the ${os === "windows" ? "Recycle Bin" : "Trash"}?`, {
      title: "Delete mods",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Cancel",
    });
    if (!ok) return;
    deleteMods.mutate(
      targets.map((m) => m.key),
      { onSuccess: () => setSelected(new Set()) },
    );
  };
  useDeleteKey(() => {
    if (selectedMods.length && !busy) void remove(selectedMods);
  }, enabled);

  const editShelves = (next: ModShelf[]) => saveShelves.mutate(next);
  const shelfOfMod = (mod: InstalledMod) => shelves.find((s) => s.modIds.includes(shelfModId(mod))) ?? null;
  const newShelf = (targets: InstalledMod[]) => {
    const id = newShelfId();
    editShelves(addShelf(shelves, id, nextShelfName(shelves), targets.map(shelfModId)));
    setRenamingShelf(id);
  };

  const onRowMenu = (event: MouseEvent<HTMLDivElement>, mod: InstalledMod) => {
    const targets = selected.has(mod.key) ? selectedMods : [mod];
    const ids = targets.map(shelfModId);
    const current = new Set(targets.map((t) => shelfOfMod(t)?.id ?? null));
    const onlyShelf = current.size === 1 ? [...current][0] : undefined;
    const multiple = targets.length > 1;
    const enable = targets.filter((item) => canToggleMod(item) && !item.isActive);
    const disable = targets.filter((item) => canToggleMod(item) && item.isActive);
    const updates = targets.filter((item) => db.get(item.key)?.update);
    openMenu(event, multiple ? "Selected mod actions" : `Actions for ${mod.name}`, [[
      enable.length > 0 && { label: multiple ? "Enable selected" : "Enable", disabled: busy, run: () => toggle(enable, true) },
      disable.length > 0 && { label: multiple ? "Disable selected" : "Disable", disabled: busy, run: () => toggle(disable, false) },
      updates.length > 0 && { label: multiple ? "Update selected…" : "Update…", disabled: busy, run: () => setDialogMods(updates) },
    ], [
      { label: multiple ? "New shelf from selected" : "New shelf with this mod", run: () => newShelf(targets) },
      ...shelves.filter((s) => s.id !== onlyShelf).map((s) => ({ label: `Move to “${s.name}”`, run: () => editShelves(moveToShelf(shelves, ids, s.id)) })),
      [...current].some((id) => id != null) && { label: "Take off shelf", run: () => editShelves(moveToShelf(shelves, ids, null)) },
    ], [
      !multiple && { label: "Show in folder", run: () => reveal.mutate(mod.key) },
      !multiple && !!mod.website && { label: "Open website", run: () => website.mutate(mod.key) },
      !multiple && !!onEditConfig && !!mod.modId && { label: "Edit config…", run: () => onEditConfig(mod.modId) },
      { label: multiple ? "Copy file paths" : "Copy file path", run: () => copyText(targets.map((item) => item.sourcePath).join("\n")) },
    ], [
      { label: multiple ? "Delete selected…" : "Delete…", danger: true, disabled: busy, run: () => remove(targets) },
    ]]);
  };

  const shelfHandlers: ShelfHandlers | undefined = shelves.length === 0 ? undefined : {
    rows: layout.rows,
    renaming: renamingShelf,
    onStartRename: setRenamingShelf,
    onRename: (id, name) => {
      setRenamingShelf(null);
      if (name && name !== shelves.find((s) => s.id === id)?.name) editShelves(updateShelf(shelves, id, { name }));
    },
    onToggleCollapsed: (header) => {
      if (header.shelf) editShelves(updateShelf(shelves, header.shelf.id, { collapsed: !header.collapsed }));
      else setOtherCollapsed(!header.collapsed);
    },
    onSelect: (header, additive) => {
      const keys = header.mods.map((m) => m.key);
      setSelected(new Set(additive ? [...selected, ...keys] : keys));
    },
    onSetActive: (targets, active) => toggle(targets, active),
    onMenu: (event, header) => onShelfMenu(event, header),
    onDropMods: (keys, shelfId) => {
      const moving = new Set(keys);
      editShelves(moveToShelf(shelves, all.filter((m) => moving.has(m.key)).map(shelfModId), shelfId));
    },
    onDropShelf: (id, before) => editShelves(reorderShelf(shelves, id, before)),
  };

  const onShelfMenu = (event: MouseEvent<HTMLElement>, header: ShelfHeader) => {
    const { shelf, installed } = header;
    const enable = installed.filter((m) => canToggleMod(m) && !m.isActive);
    const disable = installed.filter((m) => canToggleMod(m) && m.isActive);
    const index = shelf ? shelves.findIndex((s) => s.id === shelf.id) : -1;
    const allCollapsed = shelves.every((s) => s.collapsed) && otherCollapsed;
    openMenu(event, shelf ? `Shelf ${shelf.name}` : "Other mods", [[
      { label: "Select all", disabled: header.mods.length === 0, run: () => setSelected(new Set(header.mods.map((m) => m.key))) },
      { label: `Enable all (${enable.length})`, disabled: busy || enable.length === 0, run: () => toggle(enable, true) },
      { label: `Disable all (${disable.length})`, disabled: busy || disable.length === 0, run: () => toggle(disable, false) },
    ], [
      { label: header.collapsed ? "Expand" : "Collapse", run: () => shelfHandlers?.onToggleCollapsed(header) },
      {
        label: allCollapsed ? "Expand all shelves" : "Collapse all shelves",
        run: () => {
          editShelves(shelves.map((s) => ({ ...s, collapsed: !allCollapsed })));
          setOtherCollapsed(!allCollapsed);
        },
      },
    ], shelf ? [
      { label: "No colour", swatch: null, checked: !shelfColor(shelf), run: () => editShelves(updateShelf(shelves, shelf.id, { color: null })) },
      ...SHELF_COLORS.map((c) => ({ label: c.label, swatch: c.value, checked: shelf.color === c.id, run: () => editShelves(updateShelf(shelves, shelf.id, { color: c.id })) })),
    ] : [], [
      !!shelf && { label: "Rename", run: () => setRenamingShelf(shelf.id) },
      !!shelf && index > 0 && { label: "Move up", run: () => editShelves(reorderShelf(shelves, shelf.id, shelves[index - 1].id)) },
      !!shelf && index < shelves.length - 1 && { label: "Move down", run: () => editShelves(reorderShelf(shelves, shelf.id, shelves[index + 2]?.id ?? null)) },
      { label: selectedMods.length ? `New shelf from selected (${selectedMods.length})` : "New shelf", run: () => newShelf(selectedMods) },
    ], [
      !!shelf && { label: "Delete shelf (keeps the mods)", danger: true, run: () => editShelves(deleteShelf(shelves, shelf.id)) },
    ]]);
  };

  /** Installs specific versions right away (version picker, single update pill). */
  const installVersions = (requests: { key: string; version: string | null }[]) => updateMods.mutate(requests);

  const [shelfPicker, setShelfPicker] = useState<"manage" | "move" | null>(null);
  const headers = layout.rows.filter((row): row is ShelfHeader => row.kind === "shelf");
  useMenuActions("mods", {
    shelfMenu: headers.length > 0 && (() => setShelfPicker("manage")),
    moveShelf: selectedMods.length > 0 && shelves.length > 0 && (() => setShelfPicker("move")),
    small: () => setRowSize("small"),
    medium: () => setRowSize("medium"),
    large: () => setRowSize("large"),
    enabled: () => setStatus("active"),
    disabled: () => setStatus("disabled"),
    problems: () => setStatus("problems"),
    updates: () => setStatus("updates"),
    clearFilters: () => { setSearch(""); setStatus("all"); },
    paths: selectedMods.length > 0 && (() => void copyText(selectedMods.map((m) => m.sourcePath).join("\n"))),
    shelf: () => newShelf(selectedMods),
    unshelf: selectedMods.some(shelfOfMod) && (() => editShelves(moveToShelf(shelves, selectedMods.map(shelfModId), null))),
    collapseShelves: shelves.length > 0 && (() => {
      const collapse = !(otherCollapsed && shelves.every((s) => s.collapsed));
      editShelves(shelves.map((s) => ({ ...s, collapsed: collapse })));
      setOtherCollapsed(collapse);
    }),
  });

  const dbProblem = refreshDb.error?.message ?? moddb.data?.error ?? null;
  useEffect(() => {
    if (dbProblem) toast.warning(`Some mods couldn't be checked: ${dbProblem}`, { id: "moddb-check", title: "Mod DB check incomplete" });
  }, [dbProblem]);

  if (!enabled) {
    return (
      <p className="empty-state">
        Data folder not found. Set it in <strong>Settings</strong>.
      </p>
    );
  }
  if (mods.isPending) return <p className="empty-state">Loading mods…</p>;
  if (mods.isError) return <p className="empty-state error-text">Could not load mods: {mods.error.message}</p>;

  const dbState = moddb.data;
  const checking = refreshDb.isPending;
  const lastChecked = dbState?.entries.reduce((max, e) => Math.max(max, e.summary.fetchedMs), 0) ?? 0;
  const filters: { value: StatusFilter; label: string; count: number }[] = [
    { value: "all", label: summary.total === 1 ? "mod" : "mods", count: summary.total },
    { value: "active", label: "enabled", count: enabledCount },
    { value: "disabled", label: "disabled", count: summary.total - enabledCount },
    { value: "updates", label: updateCount === 1 ? "update" : "updates", count: updateCount },
    { value: "problems", label: summary.problems === 1 ? "problem" : "problems", count: summary.problems },
  ];
  const availableFilters = filters.filter((filter) => filter.count > 0 || filter.value === status);

  return (
    <div className="workspace-page">
      {shelfPicker && <Modal title={shelfPicker === "manage" ? "Manage shelves" : "Move selected mods"} onClose={() => setShelfPicker(null)}>
        {shelfPicker === "manage" ? headers.map((header) =>
          <button type="button" key={header.shelf?.id ?? ""} onClick={(event) => onShelfMenu(event, header)}>
            {header.shelf?.name ?? "Other mods"}…
          </button>) : shelves.map((shelf) =>
          <button type="button" key={shelf.id} onClick={() => {
            editShelves(moveToShelf(shelves, selectedMods.map(shelfModId), shelf.id));
            setShelfPicker(null);
          }}>{shelf.name}</button>)}
        <div className="modal-actions"><button type="button" onClick={() => setShelfPicker(null)}>Close</button></div>
      </Modal>}
      {availableFilters.length > 0 && (
        <div className="library-status" role="group" aria-label="Filter installed mods by status">
          {availableFilters.map((filter, index) => (
            <Fragment key={filter.value}>
              {index > 0 && <span aria-hidden="true">·</span>}
              <button
                type="button"
                className={"status-" + filter.value}
                aria-pressed={status === filter.value}
                onClick={() => setStatus(status === filter.value ? "all" : filter.value)}
              >
                {filter.count} {filter.label}
              </button>
            </Fragment>
          ))}
        </div>
      )}
      <SplitWorkspace name="installed-mods">
        <div className="installed-main">
          <div className="mods-toolbar wrap library-toolbar">
            <label className="search-field">
              <Icon name="search" />
              <input data-action="findMods"
                type="search"
                className="search"
                placeholder="Search mods"
                aria-label="Search installed mods"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <span className="muted small results-count" aria-live="polite">
              {visible.length === all.length ? "" : `${visible.length} of ${all.length} mods`}
            </span>
            <div className="segmented row-size" role="group" aria-label="Row size">
              {(Object.keys(ROW_SIZES) as RowSize[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className="small"
                  title={`${ROW_SIZES[key].label} rows`}
                  aria-pressed={rowSize === key}
                  onClick={() => setRowSize(key)}
                >
                  {ROW_SIZES[key].label[0]}
                </button>
              ))}
            </div>
            <div className="modlist-quick-actions" role="group" aria-label="Modlists">
              <button type="button" disabled={loadable.length === 0} title={loadable.length ? undefined : "No saved modlists"} data-action="pickList" onClick={() => setPicking(true)}>
                <Icon name="lists" />Load a modlist…
              </button>
              <button type="button" data-action="saveList" onClick={() => setSavingModlist(true)}>
                <Icon name="save" />Save current mods…
              </button>
            </div>
            <div className="library-update-actions" role="group" aria-label="Mod updates">
              <span className={`muted small update-check-status${checking ? " checking" : ""}`} aria-live="polite">
                {checking
                  ? "Checking the Mod DB…"
                  : dbState?.offline
                    ? "Offline mode"
                    : lastChecked > 0
                      ? `Checked ${formatAgo(lastChecked)}`
                      : ""}
              </span>
              <button
                type="button"
                disabled={checking || busy || dbState?.offline}
                title={dbState?.offline ? "Offline mode is on" : undefined}
                data-action="checkMods" onClick={() => refreshDb.mutate("force")}
              >
                <Icon name="refresh" />Check for updates
              </button>
              <button
                type="button"
                className="primary"
                disabled={updatable.length === 0 || busy}
                data-action="updateMods" onClick={() => setDialogMods(all.filter((m) => updatable.includes(m.key)))}
              >
                <Icon name="update" />Manage updates{updatable.length > 0 ? ` (${updatable.length})` : ""}
              </button>
            </div>
          </div>
          {!mods.data.clientSettingsFound && (
            <p className="notice">
              clientsettings.json wasn't found in the data folder. Start the game once so it creates it; until then
              enabling and disabling mods writes a new one.
            </p>
          )}
          <ModTable
            os={os}
            mods={layout.order}
            db={db}
            progress={progress}
            onUpdate={(m) => setDialogMods([m])}
            selected={selected}
            onSelectionChange={setSelected}
            sortKey={sortKey}
            sortDirection={sortDirection}
            onSort={onSort}
            onToggleActive={(m) => toggle([m], !m.isActive)}
            onRowMenu={onRowMenu}
            busy={busy}
            rowSize={rowSize}
            shelves={shelfHandlers}
            empty={all.length === 0 ? (
              <div className="empty-state">
                <p>No mods installed yet.</p>
                <button type="button" onClick={onBrowse}><Icon name="compass" />Browse the Mod DB</button>
              </div>
            ) : (
              <div className="empty-state">
                <p>No mods match.</p>
                <button type="button" data-action="clearFilters" onClick={() => { setSearch(""); setStatus("all"); }}><Icon name="eraser" />Clear filters</button>
              </div>
            )}
          />
        </div>
        {selectedMods.length > 0 && <ModDetails
          os={os}
          mods={selectedMods}
          db={db}
          busy={busy}
          progress={progress}
          onSetActive={toggle}
          onDelete={remove}
          onUpdate={(targets) => setDialogMods(targets)}
          onInstallVersion={(m, version) => installVersions([{ key: m.key, version }])}
          onEditConfig={onEditConfig}
          onClose={() => setSelected(new Set())}
        />}
        {savingModlist && (
          <SaveModlistDialog
            existing={modlists.data ?? []}
            onSaved={(s) => {
              setSavingModlist(false);
              toast.success(`Saved "${s.name}" (${s.mods.length} mods).`);
            }}
            onClose={() => setSavingModlist(false)}
          />
        )}
        {picking && (
          <ModlistPicker
            lists={loadable}
            onPick={(entry) => {
              setPicking(false);
              setLoadingModlist(entry);
            }}
            onClose={() => setPicking(false)}
          />
        )}
        {loadingModlist && (
          <LoadModlistDialog
            os={os}
            source={{ id: loadingModlist.id, file: null, online: null }}
            kind={loadingModlist.kind}
            title={loadingModlist.name}
            quickSwitch={canQuickSwitch(loadingModlist.kind) ? {
              start: quickSwitch.enabled,
              preference: quickSwitch.enabled ? quickSwitch.preference : "review",
              onRemember: quickSwitch.remember,
              onDone: (report) => {
                showQuickSwitchToast(quickSwitchNotice(loadingModlist.name, report, os));
                setLoadingModlist(null);
              },
            } : undefined}
            onShowBackup={() => setLoadingModlist(null)}
            onClose={() => setLoadingModlist(null)}
          />
        )}
        {dialogMods && (
          <UpdateDialog
            mods={dialogMods}
            db={db}
            progress={progress}
            running={updateMods.isPending}
            report={updateMods.data ?? null}
            onStart={(keys) => updateMods.mutate(keys.map((key) => ({ key, version: null })))}
            onClose={() => {
              setDialogMods(null);
              updateMods.reset();
            }}
          />
        )}
      </SplitWorkspace>
    </div>
  );
}
