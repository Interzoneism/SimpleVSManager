import { useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import type { ModlistSummary, Os, WorldBackup, WorldLaunch, WorldSummary } from "../../bindings";
import {
  useDeleteWorldBackup,
  useLaunchWorld,
  useLinkWorldModlist,
  useModlists,
  useOpenKnownFolder,
  useRestoreWorldBackup,
  useWorlds,
} from "../../api";
import { Icon } from "../../components/Icon";
import { CloseDetails, SplitWorkspace } from "../../components/SplitWorkspace";
import { toast, useErrorToast } from "../../components/Toast";
import { formatAgo, formatBytes, formatDateTime } from "../../lib/format";
import { LoadModlistDialog } from "../modlists/LoadModlistDialog";
import { ModlistCard } from "../modlists/ModlistCard";
import { ModlistPicker } from "../modlists/ModlistPicker";
import { ModlistSection } from "../modlists/ModlistSection";
import { iconThemeClass, ModlistIcon } from "../modlists/ModlistIcon";
import { kindIcons } from "../modlists/modlistCardParts";
import { canQuickSwitch } from "../modlists/modlistView";
import { quickSwitchNotice, showQuickSwitchToast, useQuickSwitch } from "../modlists/quickSwitch";
import { filterWorlds, launchSummary, linkedModlist, matchDetail } from "./worldView";

type Dialog = { kind: "link"; world: WorldSummary } | { kind: "switch"; world: WorldSummary; list: ModlistSummary };

/** Save games: link a modlist to a world, start the game straight into it, and see the mods of
 * its last 5 launches. Each launch from here copies the world first (the newest 5 are kept). */
export function Worlds({ os, enabled }: { os: Os; enabled: boolean }) {
  const worlds = useWorlds(enabled);
  const lists = useModlists();
  const link = useLinkWorldModlist();
  const launch = useLaunchWorld();
  const restore = useRestoreWorldBackup();
  const del = useDeleteWorldBackup();
  const openFolder = useOpenKnownFolder();
  const quick = useQuickSwitch();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  useErrorToast(worlds.error ?? link.error ?? restore.error ?? del.error);
  useErrorToast(launch.error, { title: "Couldn't launch Vintage Story" });

  // Played worlds change outside the app: look again whenever the window or this page comes back.
  const refetch = worlds.refetch;
  useEffect(() => {
    void refetch();
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);

  const all = worlds.data ?? [];
  const shown = useMemo(() => filterWorlds(all, search, lists.data), [all, search, lists.data]);
  const selected = all.find((w) => w.id === selectedId) ?? null;
  const busy = launch.isPending || restore.isPending || del.isPending || link.isPending;
  const pickable = (lists.data ?? []).filter((l) => l.kind !== "backup" && !l.error);

  const startGame = (w: WorldSummary) =>
    launch.mutate(w.id, { onSuccess: () => toast.success(`Starting "${w.name}".`, { id: "world-launch" }) });

  const play = (w: WorldSummary) => {
    const linked = linkedModlist(w, lists.data);
    if (linked && linked !== "missing" && !linked.active) setDialog({ kind: "switch", world: w, list: linked });
    else startGame(w);
  };

  const doRestore = async (w: WorldSummary, b: WorldBackup | null) => {
    const when = b ? formatDateTime(b.createdMs) : "before your last restore";
    const ok = await ask(
      `Put back "${w.name}" as it was ${b ? `on ${when}` : when}?\n\nThe world as it is now is kept, so you can undo this.`,
      { title: "Restore world", kind: "warning", okLabel: "Restore", cancelLabel: "Cancel" },
    );
    if (ok) restore.mutate({ id: w.id, file: b?.file ?? "before-restore.vcdbs" }, { onSuccess: () => toast.success(`Restored "${w.name}".`) });
  };

  const doDelete = async (w: WorldSummary, b: WorldBackup | null) => {
    const when = b ? formatDateTime(b.createdMs) : "before your last restore";
    const ok = await ask(`Delete the copy of "${w.name}" from ${when}? This can't be undone.`, { title: "Delete copy", kind: "warning" });
    if (ok) del.mutate({ id: w.id, file: b?.file ?? "before-restore.vcdbs" });
  };

  return (
    <SplitWorkspace name="worlds" widePane>
      <div className="installed-main">
        <div className="mods-toolbar wrap" role="group" aria-label="World actions">
          <input
            type="search"
            className="search"
            placeholder="Search worlds"
            aria-label="Search worlds"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="button" onClick={() => openFolder.mutate("saves")}><Icon name="folder" />Saves folder</button>
          <button type="button" onClick={() => openFolder.mutate("worldBackups")}><Icon name="backup" />World backups</button>
        </div>
        {worlds.isPending && <p className="empty-state">Looking for worlds…</p>}
        <div className="modlist-scroll">
          {worlds.data && (
            <ModlistSection
              title="Worlds"
              count={shown.length}
              empty={shown.length ? undefined : search.trim() ? "No matches." : "No worlds yet. Worlds you create in the game show up here."}
            >
              {shown.map((w) => (
                <WorldCard
                  key={w.id}
                  world={w}
                  lists={lists.data}
                  selected={w.id === selectedId}
                  onSelect={() => setSelectedId(w.id === selectedId ? null : w.id)}
                  onPlay={busy ? undefined : () => play(w)}
                />
              ))}
            </ModlistSection>
          )}
        </div>
      </div>
      <aside className={`details world-details${selected ? "" : " empty"}`} aria-label="World details">
        {selected ? (
          <>
            <CloseDetails onClose={() => setSelectedId(null)} />
            <WorldDetails
              world={selected}
              lists={lists.data}
              busy={busy}
              launching={launch.isPending}
              onPlay={() => play(selected)}
              onLink={() => setDialog({ kind: "link", world: selected })}
              onUnlink={() => link.mutate({ id: selected.id, modlist: null })}
              onRestore={(b) => void doRestore(selected, b)}
              onDelete={(b) => void doDelete(selected, b)}
            />
          </>
        ) : (
          <p className="muted details-empty-text">Select a world to link a modlist and see what it was played with.</p>
        )}
      </aside>
      {dialog?.kind === "link" && (
        <ModlistPicker
          lists={pickable}
          onPick={(l) => {
            const id = dialog.world.id;
            setDialog(null);
            link.mutate({ id, modlist: l.id }, { onSuccess: () => toast.success(`Linked "${l.name}" to "${dialog.world.name}".`) });
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "switch" && (
        <LoadModlistDialog
          os={os}
          source={{ id: dialog.list.id, file: null, online: null }}
          kind={dialog.list.kind}
          title={dialog.list.name}
          initialMode="replace"
          quickSwitch={canQuickSwitch(dialog.list.kind) ? {
            start: quick.enabled,
            preference: quick.enabled ? quick.preference : "review",
            onRemember: quick.remember,
            onDone: (report) => {
              const w = dialog.world;
              setDialog(null);
              const notice = quickSwitchNotice(dialog.list.name, report, os);
              if (notice.problems) showQuickSwitchToast(notice);
              startGame(w);
            },
          } : undefined}
          afterLoad={{
            label: `Play "${dialog.world.name}"`,
            run: () => {
              const w = dialog.world;
              setDialog(null);
              startGame(w);
            },
          }}
          onShowBackup={() => setDialog(null)}
          onClose={() => setDialog(null)}
        />
      )}
    </SplitWorkspace>
  );
}

function WorldCard({ world: w, lists, selected, onSelect, onPlay }: {
  world: WorldSummary;
  lists: ModlistSummary[] | undefined;
  selected: boolean;
  onSelect: () => void;
  onPlay?: () => void;
}) {
  const linked = linkedModlist(w, lists);
  const last = w.launches[0];
  const rows = [
    linked === "missing" ? "Linked modlist is gone"
      : linked ? <>Linked to <strong>{linked.name}</strong></>
      : "No modlist linked",
    last ? <>Last played with <strong>{last.matched?.name ?? `${last.mods.length} mods`}</strong></> : "Not played since the manager started tracking",
    formatBytes(w.sizeBytes),
  ];
  const outdated = last?.matched && last.matched.status !== "exact";
  return (
    <ModlistCard
      title={w.name}
      icon={linked && linked !== "missing" ? linked.icon : null}
      iconColor={linked && linked !== "missing" ? linked.iconColor : null}
      kindIcon="globe"
      rows={rows}
      facts={[w.backups.length ? `${w.backups.length} backup${w.backups.length === 1 ? "" : "s"}` : "No backups"]}
      date={w.modifiedMs ? formatAgo(w.modifiedMs) : undefined}
      badges={(outdated || (linked && linked !== "missing" && linked.active)) && <>
        {linked && linked !== "missing" && linked.active && <span className="badge active-badge" title="Your mods match the linked modlist">Ready</span>}
        {outdated && <span className="badge update-badge" title={matchDetail(last.matched!) ?? undefined}>Older versions</span>}
      </>}
      selected={selected}
      onSelect={onSelect}
      onLoad={onPlay}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
}

function WorldDetails({ world: w, lists, busy, launching, onPlay, onLink, onUnlink, onRestore, onDelete }: {
  world: WorldSummary;
  lists: ModlistSummary[] | undefined;
  busy: boolean;
  launching: boolean;
  onPlay: () => void;
  onLink: () => void;
  onUnlink: () => void;
  onRestore: (b: WorldBackup | null) => void;
  onDelete: (b: WorldBackup | null) => void;
}) {
  const linked = linkedModlist(w, lists);
  const needsSwitch = !!linked && linked !== "missing" && !linked.active;
  return (
    <>
      <div className="details-header">
        <h2>
          <span className={`details-icon-button${linked && linked !== "missing" ? iconThemeClass(linked.iconColor) : ""}`} aria-hidden="true">
            <Icon name="globe" />
          </span>
          {w.name}
        </h2>
      </div>

      <div className={`notice${linked ? "" : " quiet"}${linked === "missing" ? " warn-text" : ""}`}>
        {linked === "missing" ? (
          <>The linked modlist was deleted or renamed. Playing starts the game with your mods as they are.</>
        ) : linked ? (
          <>
            <span className="world-linked">
              <span className={`world-linked-icon${iconThemeClass(linked.iconColor)}`}><ModlistIcon icon={linked.icon} fallback={kindIcons[linked.kind]} /></span>
              Linked to <strong>{linked.name}</strong>
              {linked.active && <span className="badge active-badge">Active</span>}
            </span>
            <span className="muted small block">
              {linked.active ? "Your mods match it." : "Playing switches your mods to it first."}
            </span>
          </>
        ) : (
          <>No modlist linked. Link one and playing this world switches your mods to it first.</>
        )}
        <div className="link-row">
          <button type="button" disabled={busy} onClick={onLink}><Icon name="lists" />{linked ? "Change modlist…" : "Link a modlist…"}</button>
          {linked && <button type="button" className="link-button small" disabled={busy} onClick={onUnlink}><Icon name="close" size={13} />Unlink</button>}
        </div>
      </div>

      <div className="details-actions">
        <button type="button" className="primary" disabled={busy} onClick={onPlay}>
          <Icon name={needsSwitch ? "swap" : "play"} />
          {launching ? "Backing up and starting…" : needsSwitch ? "Switch mods and play" : "Play"}
        </button>
      </div>
      <p className="muted small">The world is backed up before it starts. The newest 5 copies are kept.</p>

      <dl className="details-facts">
        <dt>Size</dt><dd>{formatBytes(w.sizeBytes)}</dd>
        {w.modifiedMs && (<><dt>Last saved</dt><dd>{formatDateTime(w.modifiedMs)}</dd></>)}
        <dt>File</dt><dd className="small">{w.fileName}</dd>
      </dl>

      <div className="details-section">
        <h3>Last launches</h3>
        {w.launches.length === 0 ? (
          <p className="muted small">None yet. Launches are remembered from now on, from here and from the Launch button.</p>
        ) : (
          <ol className="world-launches">{w.launches.map((l) => <LaunchItem key={l.atMs} launch={l} />)}</ol>
        )}
      </div>

      <div className="details-section">
        <div className="details-section-head">
          <h3>Backups</h3>
          {w.backupsBytes > 0 && <span className="muted small">{formatBytes(w.backupsBytes)}</span>}
        </div>
        {w.backups.length === 0 && !w.hasBeforeRestore ? (
          <p className="muted small">None yet. Playing from here makes one first.</p>
        ) : (
          <table className="backup-table">
            <tbody>
              {w.backups.map((b) => (
                <tr key={b.file}>
                  <td>{formatDateTime(b.createdMs)}</td>
                  <td>{formatBytes(b.sizeBytes)}</td>
                  <td className="backup-actions">
                    <button type="button" disabled={busy} onClick={() => onRestore(b)}><Icon name="history" />Restore…</button>{" "}
                    <button type="button" className="danger" disabled={busy} onClick={() => onDelete(b)} aria-label="Delete copy" title="Delete copy"><Icon name="trash" /></button>
                  </td>
                </tr>
              ))}
              {w.hasBeforeRestore && (
                <tr>
                  <td>Before your last restore</td>
                  <td />
                  <td className="backup-actions">
                    <button type="button" disabled={busy} onClick={() => onRestore(null)}><Icon name="undo" />Undo restore…</button>{" "}
                    <button type="button" className="danger" disabled={busy} onClick={() => onDelete(null)} aria-label="Delete copy" title="Delete copy"><Icon name="trash" /></button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function LaunchItem({ launch: l }: { launch: WorldLaunch }) {
  const m = l.matched;
  const detail = m ? matchDetail(m) : null;
  return (
    <li className="world-launch">
      <div className="world-launch-head">
        <strong>{formatDateTime(l.atMs)}</strong>
        <span className="muted small">
          {[l.gameVersion && `VS ${l.gameVersion}`, l.source === "game" ? "picked in the game" : null].filter(Boolean).join(" · ")}
        </span>
      </div>
      <div>
        {m ? (
          <>
            <Icon name="lists" size={13} /> {m.name}
            {detail && <span className={`badge ${m.status === "olderVersions" ? "update-badge" : ""}`}>{detail}</span>}
          </>
        ) : (
          <span className="muted">{launchSummary(l)}</span>
        )}
      </div>
      {(l.mods.length > 0) && (
        <details className="small">
          <summary>{m?.differences.length ? "Versions and mods" : `${l.mods.length} mod${l.mods.length === 1 ? "" : "s"}`}</summary>
          {!!m?.differences.length && (
            <ul className="world-differences">
              {m.differences.map((d) => (
                <li key={d.modId}>{d.name}: <strong>{d.used}</strong> (modlist has {d.listed})</li>
              ))}
            </ul>
          )}
          <ul className="world-mods">
            {l.mods.map((mod) => <li key={mod.modId}>{mod.name} <span className="muted">{mod.version ?? ""}</span></li>)}
          </ul>
        </details>
      )}
    </li>
  );
}
