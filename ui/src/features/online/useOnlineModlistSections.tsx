import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import type { OnlineEntry } from "../../bindings";
import { useCloudStatus, useHideOnline, useMoveCloudIdentity, useOnlineModlists, useSaveOnlineCopy, useSetUpvote } from "../../api";
import { formatAgo } from "../../lib/format";
import { ModCards } from "../modlists/ModCards";
import { ModlistCard } from "../modlists/ModlistCard";
import { ModlistTable, type ModlistListItem } from "../modlists/ModlistsTable";
import type { RowSize } from "../mods/ModTable";

const UPVOTE_TIP = "Upvote modlists that someone has put effort into, so they show up above the rest. Upvotes are anonymous, and you don't need to have tried the modlist.";
import { filterOnline, onlineGameVersions, type OnlineSort } from "./onlineView";
import { iconThemeClass, ModlistIcon } from "../modlists/ModlistIcon";
import { ModlistSection } from "../modlists/ModlistSection";
import { useContextMenu } from "../../components/ContextMenu";
import { toast, useErrorToast } from "../../components/Toast";
import { Icon } from "../../components/Icon";

interface Options {
  offline: boolean;
  search: string;
  selected: string | null;
  onSelect: (id: string) => void;
  onDeselect: (id: string) => void;
  onLoad: (id: string, title: string) => void;
  onShowLocal: (id: string) => void;
  /** The online listing is only fetched while the section is open. */
  communityCollapsed: boolean;
  onToggleCommunity: () => void;
  /** Show the lists as a table instead of cards. */
  listView?: boolean;
  rowSize?: RowSize;
}

export function useOnlineModlistSections({
  offline, search, selected, onSelect, onDeselect, onLoad, onShowLocal, communityCollapsed, onToggleCommunity, listView = false, rowSize = "small",
}: Options) {
  const status = useCloudStatus(!offline);
  const listing = useOnlineModlists(!offline && !communityCollapsed);
  const hide = useHideOnline();
  const copy = useSaveOnlineCopy();
  const upvote = useSetUpvote();
  const toggleUpvote = ({ entry, upvoted }: OnlineEntry) => upvote.mutate({ registryId: entry.registryId, upvote: !upvoted });
  const move = useMoveCloudIdentity();
  const openMenu = useContextMenu();
  const [sort, setSort] = useState<OnlineSort>("newest");
  const [gameVersion, setGameVersion] = useState("");
  const [minFollowers, setMinFollowers] = useState(0);

  // Your own published modlists are under Saved modlists, so they aren't listed here.
  const all = useMemo(() => (listing.data?.entries ?? []).filter((e) => !e.mine), [listing.data]);
  const gameVersions = useMemo(() => onlineGameVersions(all), [all]);
  const visible = useMemo(
    () => filterOnline(all, search, sort, { gameVersion, minFollowers }),
    [all, search, sort, gameVersion, minFollowers],
  );
  const filtering = !!search.trim() || !!gameVersion || minFollowers > 0;
  const current = all.find((e) => e.entry.registryId === selected) ?? null;
  const hiddenCount = (listing.data?.hiddenModlists ?? 0) + (listing.data?.hiddenAuthors ?? 0);
  useErrorToast(hide.error ?? copy.error ?? move.error ?? upvote.error);
  const staleReason = listing.data?.error ?? null;
  useEffect(() => {
    if (staleReason) toast.warning(staleReason, { id: "online-modlists-stale", title: "Couldn't refresh online modlists" });
  }, [staleReason]);
  const busy = copy.isPending || hide.isPending;

  const startLoad = ({ entry }: OnlineEntry) =>
    onLoad(entry.registryId, entry.name ?? "Online modlist");

  const saveCopy = ({ entry }: OnlineEntry, follow: boolean) =>
    copy.mutate(
      { registryId: entry.registryId, follow },
      { onSuccess: (s) => toast.success(follow ? `Following "${s.name}".` : `Saved "${s.name}".`) },
    );

  const hideList = ({ entry }: OnlineEntry) =>
    hide.mutate({ registryId: entry.registryId }, { onSuccess: () => onDeselect(entry.registryId) });

  const onCardMenu = (event: MouseEvent<HTMLElement>, list: OnlineEntry) => {
    const { entry, localId } = list;
    onSelect(entry.registryId);
    openMenu(event, `Actions for ${entry.name ?? "this modlist"}`, [[
      { label: "Load…", disabled: busy, run: () => startLoad(list) },
      !!localId && { label: "Show my copy", run: () => onShowLocal(localId) },
      !localId && { label: "Follow", disabled: busy, run: () => saveCopy(list, true) },
      !localId && { label: "Save a copy", disabled: busy, run: () => saveCopy(list, false) },
    ], [
      { label: "Hide modlist", disabled: busy, run: () => hideList(list) },
    ]]);
  };

  const doMove = async () => {
    const ok = await ask(
      "Move your account and published modlists to the new server?",
      { title: "Move account", okLabel: "Move", cancelLabel: "Cancel" },
    );
    if (!ok) return;
    move.mutate(undefined, {
      onSuccess: (r) =>
        toast.success(
          r.moved.length
            ? `Moved. Published: ${r.moved.map((n) => `"${n}"`).join(", ")}.`
            : "Moved.",
        ),
    });
  };

  const card = (list: OnlineEntry) => {
    const { entry, subscribed, subscribers } = list;
    const rows = [
      <>By <strong>{entry.uploader ?? "unknown author"}</strong></>,
      <><strong>{entry.mods.length}</strong> mod{entry.mods.length === 1 ? "" : "s"}</>,
      entry.gameVersion ? `VS ${entry.gameVersion}` : "Any game version",
    ];
    const facts = [`Revision ${entry.revision}`];
    return (
      <ModlistCard
        key={entry.registryId}
        title={entry.name ?? "Unnamed modlist"}
        icon={entry.icon}
        iconColor={entry.iconColor}
        kindIcon="community"
        rows={rows}
        facts={facts}
        date={entry.updatedMs ? formatAgo(entry.updatedMs) : undefined}
        followers={subscribers}
        following={subscribed}
        upvotes={list.upvotes}
        selected={selected === entry.registryId}
        onSelect={() => onSelect(entry.registryId)}
        onLoad={busy ? undefined : () => startLoad(list)}
        onContextMenu={(event) => onCardMenu(event, list)}
      />
    );
  };

  const row = (list: OnlineEntry): ModlistListItem => {
    const { entry } = list;
    return {
      key: entry.registryId,
      name: entry.name ?? "Unnamed modlist",
      icon: entry.icon,
      iconColor: entry.iconColor,
      kindIcon: "community",
      author: entry.uploader,
      mods: entry.mods.length,
      gameVersion: entry.gameVersion,
      followers: list.subscribers,
      upvotes: list.upvotes,
      updatedMs: entry.updatedMs,
      detail: `Revision ${entry.revision}`,
      following: list.subscribed,
      selected: selected === entry.registryId,
      onSelect: () => onSelect(entry.registryId),
      onLoad: busy ? undefined : () => startLoad(list),
      onContextMenu: (event) => onCardMenu(event, list),
    };
  };

  if (offline) {
    return { sections: <p className="muted small section-empty">Offline mode is on.</p> };
  }

  const noMatches = filtering ? "No matches." : null;
  const communityToolbar = (
    <div className="mods-toolbar wrap section-toolbar">
        {!listView && <select aria-label="Sort online modlists" value={sort} onChange={(e) => setSort(e.target.value as OnlineSort)}>
          <option value="newest">Recently updated</option>
          <option value="upvotes">Most upvoted</option>
          <option value="subscribers">Most followed</option>
          <option value="mods">Most mods</option>
          <option value="name">Name</option>
        </select>}
        <select aria-label="Filter by game version" value={gameVersion} onChange={(e) => setGameVersion(e.target.value)}>
          <option value="">Any game version</option>
          {gameVersion && !gameVersions.includes(gameVersion) && <option value={gameVersion}>VS {gameVersion}.x</option>}
          {gameVersions.map((v) => <option key={v} value={v}>VS {v}.x</option>)}
        </select>
        <select aria-label="Filter by followers" value={minFollowers} onChange={(e) => setMinFollowers(Number(e.target.value))}>
          <option value={0}>Any followers</option>
          {[1, 5, 10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}+ followers</option>)}
        </select>
        <span className="muted small">{listing.isSuccess && `${visible.length} of ${all.length} online`}</span>
        {hiddenCount > 0 && (
          <button type="button" className="link-button small" data-action="unhide" onClick={() => hide.mutate({ clear: true })}>
            <Icon name="eye" size={13} />Show {hiddenCount} hidden
          </button>
        )}
        <div className="header-spacer" />
        <button type="button" disabled={listing.isFetching} data-action="refreshCommunity" onClick={() => void listing.refetch()}>
          <Icon name="refresh" />{listing.isFetching ? "Refreshing…" : "Refresh online modlists"}
        </button>
    </div>
  );
  const loaded = listing.isSuccess;
  const sections = (
    <>
      {status.data?.legacyIdentity && (
        <p className="notice warn-text">
          Move your account to publish and send reports.{" "}
          <button type="button" className="link-button" disabled={move.isPending} data-action="moveIdentity" onClick={() => void doMove()}>
            <Icon name="goTo" size={13} />{move.isPending ? "Moving…" : "Move account…"}
          </button>
        </p>
      )}
      {status.data?.signInProblem && <p className="notice warn-text">{status.data.signInProblem}</p>}
      {listing.isError && <p className="empty-state error-text">{listing.error.message}</p>}
          <ModlistSection
            title="From the community"
            count={loaded && !communityCollapsed ? visible.length : undefined}
            collapsed={communityCollapsed}
            onToggle={onToggleCommunity}
            toolbar={communityToolbar}
            empty={!loaded ? "Loading online modlists…" : visible.length ? undefined : noMatches ?? "No modlists."}
            list={listView}
          >
            {listView
              ? <ModlistTable items={visible.map(row)} label="From the community" layoutKey="modlists-community-columns" sortKey="modlists-community-sort" rowSize={rowSize} online />
              : visible.map(card)}
          </ModlistSection>
    </>
  );

  const details = current && (
    <OnlineDetails
      entry={current}
      busy={busy}
      onLoad={() => startLoad(current)}
      onCopy={(follow) => saveCopy(current, follow)}
      onShowLocal={onShowLocal}
      onHide={() => hideList(current)}
      onUpvote={() => toggleUpvote(current)}
      onHideAuthor={() => current.entry.uploader && hide.mutate(
        { author: current.entry.uploader },
        { onSuccess: () => onDeselect(current.entry.registryId) },
      )}
    />
  );
  return { sections, details };
}

interface DetailsProps {
  entry: OnlineEntry;
  busy: boolean;
  onLoad: () => void;
  onCopy: (follow: boolean) => void;
  onShowLocal: (id: string) => void;
  onHide: () => void;
  onHideAuthor: () => void;
  onUpvote: () => void;
}

function OnlineDetails({ entry, busy, onLoad, onCopy, onShowLocal, onHide, onHideAuthor, onUpvote }: DetailsProps) {
  const e = entry.entry;
  return (
    <>
      <div className="details-header">
        <h2>
          <span className={`details-icon-button${iconThemeClass(e.iconColor)}`} aria-hidden="true"><ModlistIcon icon={e.icon} fallback="community" /></span>
          {e.name ?? "Unnamed modlist"}
        </h2>
      </div>
      {e.description && <p className="description">{e.description}</p>}
      <dl className="details-facts">
        <dt>Made by</dt>
        <dd>{e.uploader ?? "Unknown"}</dd>
        {e.gameVersion && (<><dt>Game version</dt><dd>{e.gameVersion}</dd></>)}
        <dt>Revision</dt>
        <dd>{e.revision}</dd>
        {e.updatedMs && (<><dt>Updated</dt><dd>{new Date(e.updatedMs).toLocaleString()}</dd></>)}
        <dt>Following</dt>
        <dd>{entry.subscribers}</dd>
        <dt>Upvotes</dt>
        <dd>{entry.upvotes}</dd>
      </dl>
      <div className="details-actions">
        <button type="button" className="primary" disabled={busy} data-action="loadOnline" onClick={onLoad}><Icon name="load" />Load…</button>
        {entry.localId ? (
          <button type="button" data-action="showCopy" onClick={() => onShowLocal(entry.localId!)}><Icon name="goTo" />Show my copy</button>
        ) : (
          <>
            <button type="button" disabled={busy} data-action="follow" onClick={() => onCopy(true)}>
              <Icon name="follow" />Follow
            </button>
            <button type="button" disabled={busy} data-action="saveCopy" onClick={() => onCopy(false)}><Icon name="copy" />Save a copy</button>
          </>
        )}
        <button type="button" className={entry.upvoted ? "upvoted" : undefined} title={entry.upvoted ? `You upvoted this modlist. Click to take it back.\n\n${UPVOTE_TIP}` : UPVOTE_TIP} aria-pressed={entry.upvoted} data-action="vote" onClick={onUpvote}>
          <Icon name="upvote" />Upvote
        </button>
        <button type="button" disabled={busy} data-action="hideList" onClick={onHide}><Icon name="hide" />Hide</button>
        {e.uploader && <button type="button" disabled={busy} data-action="hideAuthor" onClick={onHideAuthor}><Icon name="hide" />Hide all from {e.uploader}</button>}
      </div>
      <ModCards mods={e.mods.map((m) => ({ modId: m.modId, version: m.version, isActive: null }))} />
    </>
  );
}
