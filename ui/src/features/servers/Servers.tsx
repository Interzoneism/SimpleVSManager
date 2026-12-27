import { useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import type { PublicServer, SavedServer } from "../../bindings";
import {
  useDeleteServer,
  useDownloadedServerMods,
  useFavoritePublicServer,
  useJoinServer,
  useMods,
  useOpenKnownFolder,
  usePublicServers,
  useSaveServer,
  useSavedServers,
  useSetServerFavorite,
} from "../../api";
import { Icon } from "../../components/Icon";
import { CloseDetails, SplitWorkspace } from "../../components/SplitWorkspace";
import { toast, useErrorToast } from "../../components/Toast";
import { formatAgo, formatDateTime } from "../../lib/format";
import { Modal } from "../modlists/Modal";
import { ModlistCard } from "../modlists/ModlistCard";
import { ModlistSection } from "../modlists/ModlistSection";
import {
  defaultFilter,
  filterSaved,
  filterServers,
  modsSummary,
  playersLabel,
  playstyleLabel,
  plural,
  publicEntry,
  savedEntry,
  serverModRows,
  versionMatches,
  type ModState,
  type ServerFilter,
  type ServerSort,
} from "./serverView";

type View = "mine" | "public";
/** The selected server: a saved one by id, or a public one by address. */
type Selection = { kind: "saved"; id: string } | { kind: "public"; address: string };
type Dialog =
  | { kind: "edit"; server: SavedServer | null }
  | { kind: "password"; name: string; address: string; password: string; remember: boolean };

/** Everything the details panel and the join flow need about one server. */
type ServerInfo = { name: string; address: string; saved?: SavedServer; listed?: PublicServer };

const SORTS: { value: ServerSort; label: string }[] = [
  { value: "players", label: "Most players" },
  { value: "name", label: "Name" },
  { value: "fewestMods", label: "Fewest mods" },
  { value: "mostMods", label: "Most mods" },
];

/** Multiplayer servers: the game's public list, your favorites, servers added by address (private
 * servers aren't on the public list) and recently joined ones. Join starts the game straight into
 * the server; the game downloads the server's mods into its own folder. */
export function Servers({ enabled, gameVersion, shortcut }: { enabled: boolean; gameVersion: string | null; shortcut: boolean }) {
  const [view, setView] = useState<View>("mine");
  const saved = useSavedServers(enabled);
  const listed = usePublicServers(enabled);
  const mods = useMods(enabled);
  const downloaded = useDownloadedServerMods(enabled);
  const join = useJoinServer();
  const save = useSaveServer();
  const del = useDeleteServer();
  const star = useSetServerFavorite();
  const starPublic = useFavoritePublicServer();
  const openFolder = useOpenKnownFolder();
  const [filter, setFilter] = useState<ServerFilter>(() => defaultFilter(gameVersion));
  const [selection, setSelection] = useState<Selection | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  useErrorToast(save.error ?? del.error ?? star.error ?? starPublic.error);
  useErrorToast(join.error, { title: "Couldn't join the server" });

  const set = <K extends keyof ServerFilter>(key: K, value: ServerFilter[K]) => setFilter((f) => ({ ...f, [key]: value }));
  const publicList = listed.data?.servers;
  const savedList = saved.data ?? [];
  const shownPublic = useMemo(() => filterServers(publicList ?? [], filter), [publicList, filter]);
  const shownSaved = useMemo(() => filterSaved(savedList, filter.search), [savedList, filter.search]);
  const favorites = shownSaved.filter((s) => s.favorite);
  const recent = shownSaved.filter((s) => !s.favorite);

  const info = (sel: Selection | null): ServerInfo | null => {
    if (!sel) return null;
    if (sel.kind === "saved") {
      const s = savedList.find((x) => x.id === sel.id);
      return s ? { name: s.name, address: s.address, saved: s, listed: publicEntry(s.address, publicList) } : null;
    }
    const p = publicList?.find((x) => x.address === sel.address);
    return p ? { name: p.name, address: p.address, listed: p, saved: savedEntry(p.address, savedList) } : null;
  };
  const selected = info(selection);
  const busy = join.isPending;

  const startJoin = (s: ServerInfo, askPassword = false) => {
    const known = s.saved?.password ?? null;
    if (askPassword || (s.listed?.hasPassword && !known)) {
      setDialog({ kind: "password", name: s.name, address: s.address, password: known ?? "", remember: !!known });
      return;
    }
    join.mutate({ name: s.name, address: s.address, password: known, rememberPassword: false });
  };

  const toggleFavorite = (s: ServerInfo) => {
    if (s.saved) star.mutate({ id: s.saved.id, favorite: !s.saved.favorite });
    else starPublic.mutate({ name: s.name, address: s.address }, { onSuccess: () => toast.success(`Added "${s.name}" to your favorites.`) });
  };

  const remove = async (s: SavedServer) => {
    const ok = await ask(`Remove "${s.name}" from your servers?`, { title: "Remove server", kind: "warning", okLabel: "Remove", cancelLabel: "Cancel" });
    if (!ok) return;
    del.mutate(s.id);
    if (selection?.kind === "saved" && selection.id === s.id) setSelection(null);
  };

  const selectSaved = (s: SavedServer) =>
    setSelection(selection?.kind === "saved" && selection.id === s.id ? null : { kind: "saved", id: s.id });
  const selectPublic = (p: PublicServer) =>
    setSelection(selection?.kind === "public" && selection.address === p.address ? null : { kind: "public", address: p.address });

  const savedCard = (s: SavedServer) => {
    const p = publicEntry(s.address, publicList);
    return (
      <ServerCard
        key={s.id}
        title={s.name}
        address={s.address}
        listed={p}
        saved={s}
        gameVersion={gameVersion}
        selected={selection?.kind === "saved" && selection.id === s.id}
        onSelect={() => selectSaved(s)}
        onJoin={busy ? undefined : () => startJoin({ name: s.name, address: s.address, saved: s, listed: p })}
      />
    );
  };

  return (
    <SplitWorkspace name="servers" widePane>
      <div className="installed-main">
        <div className="mods-toolbar wrap" role="group" aria-label="Server actions">
          <div className="segmented" role="group" aria-label="Server list">
            <button type="button" aria-pressed={view === "mine"} data-action="mine" onClick={() => setView("mine")}>
              <Icon name="star" />My servers{saved.data ? ` (${savedList.length})` : ""}
            </button>
            <button type="button" aria-pressed={view === "public"} data-action="public" onClick={() => setView("public")}>
              <Icon name="globe" />Public servers{publicList ? ` (${publicList.length})` : ""}
            </button>
          </div>
          <input data-action="findServer"
            type="search"
            className="search"
            placeholder={view === "public" ? "Search servers and mods" : "Search your servers"}
            aria-label="Search servers"
            value={filter.search}
            onChange={(e) => set("search", e.target.value)}
          />
          <button type="button" data-action="addServer" onClick={() => setDialog({ kind: "edit", server: null })}><Icon name="plus" />Add server</button>
          {view === "public" && (
            <button type="button" disabled={listed.isFetching} data-action="refreshServers" onClick={() => void listed.refetch()}>
              <Icon name="refresh" />{listed.isFetching ? "Refreshing…" : "Refresh"}
            </button>
          )}
        </div>
        {view === "public" && (
          <div className="mods-toolbar wrap server-filters" role="group" aria-label="Filters">
            <select aria-label="Game version" value={filter.gameVersion ?? ""} onChange={(e) => set("gameVersion", e.target.value || null)}>
              {gameVersion && <option value={gameVersion}>Your version ({gameVersion})</option>}
              <option value="">Any game version</option>
            </select>
            <select aria-label="Sort by" value={filter.sort} onChange={(e) => set("sort", e.target.value as ServerSort)}>
              {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <FilterToggle label="Has players" checked={filter.hideEmpty} onChange={(v) => set("hideEmpty", v)} />
            <FilterToggle label="No mods" checked={filter.vanillaOnly} onChange={(v) => set("vanillaOnly", v)} />
            <FilterToggle label="Hide password" checked={filter.hidePassword} onChange={(v) => set("hidePassword", v)} />
            <FilterToggle label="Hide whitelist" checked={filter.hideWhitelisted} onChange={(v) => set("hideWhitelisted", v)} />
            {listed.data && <span className="muted small">Updated {formatAgo(listed.data.fetchedMs)}</span>}
          </div>
        )}
        {shortcut && (
          <p className="notice quiet small">
            A launch shortcut is set in Settings, so Join opens the game's main menu. Pick the server under Multiplayer there.
          </p>
        )}
        <div className="modlist-scroll">
          {view === "mine" ? (
            <>
              <ModlistSection
                title="Favorites"
                count={favorites.length}
                empty={favorites.length ? undefined : filter.search.trim() ? "No matches." : "No favorites yet. Star a public server, or use Add server for a private one: friends' servers aren't on the public list, so add them by their address."}
              >
                {favorites.map(savedCard)}
              </ModlistSection>
              <ModlistSection
                title="Recently joined"
                count={recent.length}
                empty={recent.length ? undefined : filter.search.trim() ? "No matches." : "Servers you join from here show up here."}
              >
                {recent.map(savedCard)}
              </ModlistSection>
            </>
          ) : (
            <>
              {listed.isPending && <p className="empty-state">Getting the public server list…</p>}
              {listed.isError && (
                <div className="notice error-text">
                  {listed.error.message}{" "}
                  <button type="button" className="link-button" onClick={() => void listed.refetch()}>Try again</button>
                </div>
              )}
              {publicList && (
                <ModlistSection
                  title="Public servers"
                  count={shownPublic.length}
                  empty={shownPublic.length ? undefined : "No servers match these filters."}
                >
                  {shownPublic.map((p) => (
                    <ServerCard
                      key={p.address}
                      title={p.name}
                      address={p.address}
                      listed={p}
                      saved={savedEntry(p.address, savedList)}
                      gameVersion={gameVersion}
                      selected={selection?.kind === "public" && selection.address === p.address}
                      onSelect={() => selectPublic(p)}
                      onJoin={busy ? undefined : () => startJoin({ name: p.name, address: p.address, listed: p, saved: savedEntry(p.address, savedList) })}
                    />
                  ))}
                </ModlistSection>
              )}
            </>
          )}
        </div>
      </div>
      {selected && (
        <aside className="details server-details" aria-label="Server details">
          <CloseDetails onClose={() => setSelection(null)} />
          <ServerDetails
            server={selected}
            gameVersion={gameVersion}
            busy={busy}
            joining={join.isPending}
            rows={selected.listed ? serverModRows(selected.listed.mods, mods.data?.mods, downloaded.data) : null}
            onJoin={(askPassword) => startJoin(selected, askPassword)}
            onFavorite={() => toggleFavorite(selected)}
            onEdit={selected.saved ? () => setDialog({ kind: "edit", server: selected.saved! }) : undefined}
            onRemove={selected.saved ? () => void remove(selected.saved!) : undefined}
            onOpenFolder={() => openFolder.mutate("modsByServer")}
          />
        </aside>
      )}
      {dialog?.kind === "edit" && (
        <EditServerDialog
          server={dialog.server}
          busy={save.isPending}
          onSave={(input) =>
            save.mutate(input, {
              onSuccess: (list) => {
                setDialog(null);
                setView("mine");
                const s = list.find((x) => x.address.toLowerCase() === input.address.trim().toLowerCase()) ?? list.find((x) => x.id === input.id);
                if (s) setSelection({ kind: "saved", id: s.id });
                toast.success(dialog.server ? "Server saved." : `Added "${s?.name ?? input.address}" to your servers.`);
              },
            })
          }
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "password" && (
        <PasswordDialog
          name={dialog.name}
          password={dialog.password}
          remember={dialog.remember}
          onJoin={(password, remember) => {
            const d = dialog;
            setDialog(null);
            join.mutate({ name: d.name, address: d.address, password: password || null, rememberPassword: remember });
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </SplitWorkspace>
  );
}

function FilterToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toolbar-toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

function ServerBadges({ listed, saved, gameVersion }: { listed?: PublicServer; saved?: SavedServer; gameVersion: string | null }) {
  const wrongVersion = listed && !versionMatches(listed.gameVersion, gameVersion);
  return (
    <>
      {saved?.favorite && <span title="Favorite" role="img" aria-label="Favorite">★</span>}
      {wrongVersion && <span className="badge update-badge" title={`Runs Vintage Story ${listed.gameVersion}; you have ${gameVersion}`}>Version {listed.gameVersion}</span>}
      {listed?.hasPassword && <span className="small" title="Needs a password">Password</span>}
      {listed?.whitelisted && <span className="small" title="Only players on the server's whitelist can join">Whitelist</span>}
    </>
  );
}

function ServerCard({ title, address, listed, saved, gameVersion, selected, onSelect, onJoin }: {
  title: string;
  address: string;
  listed?: PublicServer;
  saved?: SavedServer;
  gameVersion: string | null;
  selected: boolean;
  onSelect: () => void;
  onJoin?: () => void;
}) {
  const rows = listed
    ? [
        <><strong>{playersLabel(listed)}</strong>{listed.playstyle && <> · {playstyleLabel(listed.playstyle)}</>}</>,
        listed.mods.length ? plural(listed.mods.length, "mod") : "No mods",
        address,
      ]
    : [saved?.notes || "Private or not on the public list", address];
  const showBadges = saved?.favorite || listed?.hasPassword || listed?.whitelisted || (listed && !versionMatches(listed.gameVersion, gameVersion));
  return (
    <ModlistCard
      title={title}
      kindIcon={listed ? "globe" : "lists"}
      rows={rows}
      facts={listed?.gameVersion ? [`VS ${listed.gameVersion}`] : []}
      date={saved?.lastJoinedMs ? `joined ${formatAgo(saved.lastJoinedMs)}` : undefined}
      badges={showBadges && <ServerBadges listed={listed} saved={saved} gameVersion={gameVersion} />}
      selected={selected}
      onSelect={onSelect}
      onLoad={onJoin}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
}

const STATE_TEXT: Record<ModState, string> = {
  installed: "In your mods",
  downloaded: "Already downloaded",
  otherVersion: "Other version, downloads on join",
  missing: "Downloads on join",
};

function ServerDetails({ server: s, gameVersion, busy, joining, rows, onJoin, onFavorite, onEdit, onRemove, onOpenFolder }: {
  server: ServerInfo;
  gameVersion: string | null;
  busy: boolean;
  joining: boolean;
  rows: ReturnType<typeof serverModRows> | null;
  onJoin: (askPassword: boolean) => void;
  onFavorite: () => void;
  onEdit?: () => void;
  onRemove?: () => void;
  onOpenFolder: () => void;
}) {
  const l = s.listed;
  const wrongVersion = l && !versionMatches(l.gameVersion, gameVersion);
  const copy = () => {
    void navigator.clipboard.writeText(s.address).then(
      () => toast.success(`Copied ${s.address}. Friends add it under Multiplayer, Add new server.`, { id: "server-copied" }),
      () => toast.error("Couldn't copy the address."),
    );
  };
  return (
    <>
      <div className="details-header">
        <h2>
          <span className="details-icon-button" aria-hidden="true"><Icon name={l ? "globe" : "lists"} /></span>
          {s.name}
        </h2>
      </div>
      <div className="server-badges"><ServerBadges listed={l} saved={s.saved} gameVersion={gameVersion} /></div>

      <div className="details-actions">
        <button type="button" className="primary" disabled={busy} data-action="join" onClick={() => onJoin(false)}>
          <Icon name="play" />{joining ? "Starting…" : "Join"}
        </button>
        <button type="button" disabled={busy} data-action="joinPassword" onClick={() => onJoin(true)}><Icon name="edit" />Join with password…</button>
        <button type="button" data-action="starServer" onClick={onFavorite} aria-pressed={!!s.saved?.favorite}>
          <Icon name="star" />{s.saved?.favorite ? "Unfavorite" : "Favorite"}
        </button>
      </div>
      {wrongVersion && (
        <p className="notice warn-text small">
          This server runs Vintage Story {l.gameVersion} and you have {gameVersion}. The game usually refuses to join a server on another version.
        </p>
      )}
      {l?.whitelisted && <p className="muted small">Whitelisted: only players the server's owner added can join.</p>}

      <dl className="details-facts">
        <dt>Address</dt>
        <dd>
          <code>{s.address}</code>{" "}
          <button type="button" className="link-button small" data-action="address" onClick={copy} title="Copy the address to share it"><Icon name="copy" size={13} />Copy</button>
        </dd>
        {l && (<><dt>Players</dt><dd>{playersLabel(l)}</dd></>)}
        {l?.gameVersion && (<><dt>Game version</dt><dd>{l.gameVersion}</dd></>)}
        {l?.playstyle && (<><dt>Play style</dt><dd>{playstyleLabel(l.playstyle)}</dd></>)}
        {s.saved?.password && (<><dt>Password</dt><dd>Saved</dd></>)}
        {s.saved?.lastJoinedMs && (<><dt>Last joined</dt><dd>{formatDateTime(s.saved.lastJoinedMs)}</dd></>)}
        {!l && (<><dt>Public list</dt><dd className="muted">Not on it (a private server, or offline right now)</dd></>)}
      </dl>
      {l?.description && <p className="server-description">{l.description}</p>}
      {s.saved?.notes && <p className="server-description">{s.saved.notes}</p>}
      {(onEdit || onRemove) && (
        <div className="link-row">
          {onEdit && <button type="button" className="link-button small" data-action="editServer" onClick={onEdit}><Icon name="edit" size={13} />Edit</button>}
          {onRemove && <button type="button" className="link-button small" data-action="removeServer" onClick={onRemove}><Icon name="trash" size={13} />Remove</button>}
        </div>
      )}

      {rows && (
        <div className="details-section">
          <div className="details-section-head">
            <h3>Mods</h3>
            <span className="muted small">{modsSummary(rows)}</span>
          </div>
          {rows.length > 0 ? (
            <>
              <p className="muted small">
                The game downloads the server's mods when you join and keeps them in their own folder, apart from your own mods.{" "}
                <button type="button" className="link-button small" onClick={onOpenFolder}>Open that folder</button>
              </p>
              <ul className="server-mods">
                {rows.map((r) => (
                  <li key={r.modId} className={`server-mod ${r.state}`}>
                    <span className="server-mod-name">{r.name}</span>
                    <span className="muted small">{r.version}</span>
                    <span className="server-mod-state small">{STATE_TEXT[r.state]}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="muted small">This server runs the game without mods.</p>
          )}
        </div>
      )}
      {!l && (
        <p className="muted small">
          The server's mods aren't known until you join. The game downloads them then, into their own folder.
        </p>
      )}
    </>
  );
}

function EditServerDialog({ server, busy, onSave, onClose }: {
  server: SavedServer | null;
  busy: boolean;
  onSave: (input: { id: string | null; name: string; address: string; password: string | null; notes: string | null }) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(server?.name ?? "");
  const [address, setAddress] = useState(server?.address ?? "");
  const [password, setPassword] = useState(server?.password ?? "");
  const [notes, setNotes] = useState(server?.notes ?? "");
  const submit = () => onSave({ id: server?.id ?? null, name, address, password: password || null, notes: notes || null });
  return (
    <Modal title={server ? "Edit server" : "Add server"} onClose={onClose} busy={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {!server && (
          <p className="muted small">
            For a friend's or other private server, ask the owner for its address (and password, if it has one). The port is only needed when it isn't 42420.
          </p>
        )}
        <div className="form-grid">
          <label className="form-label" htmlFor="server-address">Address</label>
          <input id="server-address" type="text" autoFocus placeholder="play.example.com or 203.0.113.5:42420" value={address} onChange={(e) => setAddress(e.target.value)} />
          <label className="form-label" htmlFor="server-name">Name</label>
          <input id="server-name" type="text" placeholder="Optional, such as Friends' server" value={name} onChange={(e) => setName(e.target.value)} />
          <label className="form-label" htmlFor="server-password">Password</label>
          <input id="server-password" type="password" autoComplete="off" placeholder="Leave empty if none" value={password} onChange={(e) => setPassword(e.target.value)} />
          <label className="form-label" htmlFor="server-notes">Notes</label>
          <input id="server-notes" type="text" placeholder="Optional" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {password && <p className="muted small">The password is stored in the manager's folder on this computer.</p>}
        <div className="modal-actions">
          <span className="header-spacer" />
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="primary" disabled={busy || !address.trim()}><Icon name="save" />{server ? "Save" : "Add server"}</button>
        </div>
      </form>
    </Modal>
  );
}

function PasswordDialog({ name, password: initial, remember: initialRemember, onJoin, onClose }: {
  name: string;
  password: string;
  remember: boolean;
  onJoin: (password: string, remember: boolean) => void;
  onClose: () => void;
}) {
  const [password, setPassword] = useState(initial);
  const [remember, setRemember] = useState(initialRemember);
  return (
    <Modal title={`Join "${name}"`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onJoin(password, remember);
        }}
      >
        <div className="form-grid">
          <label className="form-label" htmlFor="join-password">Password</label>
          <input id="join-password" type="password" autoComplete="off" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember the password on this computer
        </label>
        <div className="modal-actions">
          <span className="header-spacer" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary"><Icon name="play" />Join</button>
        </div>
      </form>
    </Modal>
  );
}
