import { useCallback, useRef, useState } from "react";
import { ask, open } from "@tauri-apps/plugin-dialog";
import type { DetectedEnvironment, GameInstallProgress } from "../../bindings";
import {
  useChangeProfile,
  useGameInstallProgress,
  useInstallableGameVersions,
  useInstallGameVersion,
  useProfileGameVersions,
  useSetDataDirectory,
  useSetGameDirectory,
  useSelectFlatpak,
} from "../../api";
import { Modal } from "../modlists/Modal";
import { Icon } from "../../components/Icon";
import { useErrorToast } from "../../components/Toast";

/** Every profile name, the active one included, in the order they were made. */
export function profileNames(env: DetectedEnvironment): string[] {
  const s = env.settings;
  const names = s.profiles.map((p) => p.name);
  return names.includes(s.activeProfile) ? names : [s.activeProfile, ...names];
}

/** Switch, create, duplicate, rename and delete game profiles (opened from the header). */
export type ProfileMode = "manage" | "create" | "duplicate" | "rename" | "install";
export function ProfilesDialog({ env, onClose, mode = "manage" }: { env: DetectedEnvironment; onClose: () => void; mode?: ProfileMode }) {
  const change = useChangeProfile();
  const flatpak = useSelectFlatpak();
  const [newFlatpak, setNewFlatpak] = useState(false);
  const setGame = useSetGameDirectory();
  const setData = useSetDataDirectory();
  const install = useInstallGameVersion();
  useErrorToast(change.error ?? flatpak.error ?? setGame.error ?? setData.error ?? install.error);
  const s = env.settings;
  const names = profileNames(env);
  const busy = flatpak.isPending || change.isPending || setGame.isPending || setData.isPending || install.isPending;
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(mode === "rename" ? { from: s.activeProfile, to: s.activeProfile } : null);
  const versions = useProfileGameVersions(env).data ?? {};
  const [newName, setNewName] = useState(mode === "duplicate" ? s.activeProfile + " copy" : "");
  /** Duplicating this profile instead of picking folders. */
  const [copyFrom, setCopyFrom] = useState<string | null>(mode === "duplicate" ? s.activeProfile : null);
  /** null = the active profile's game folder. */
  const [newGame, setNewGame] = useState<string | null>(null);
  /** null = a new, empty data folder. */
  const [newData, setNewData] = useState<string | null>(null);
  /** Download this game version for the new profile (Linux and macOS). */
  const [installVersion, setInstallVersion] = useState<string | null>(null);
  const [showVersions, setShowVersions] = useState(mode === "install" && env.os !== "windows");
  const canInstall = env.os !== "windows";
  const installable = useInstallableGameVersions(canInstall && showVersions);
  const [progress, setProgress] = useState<GameInstallProgress | null>(null);
  useGameInstallProgress(useCallback((p: GameInstallProgress) => setProgress(p), []));
  const nameInput = useRef<HTMLInputElement>(null);

  const pick = async (title: string, current: string | undefined, apply: (p: string) => void) => {
    const chosen = await open({ directory: true, multiple: false, title, defaultPath: current });
    if (typeof chosen === "string") apply(chosen);
  };

  const duplicate = (name: string) => {
    setCopyFrom(name);
    setNewName(`${name} copy`);
    nameInput.current?.focus();
    requestAnimationFrame(() => nameInput.current?.select());
  };

  const resetNew = () => {
    setNewName("");
    setCopyFrom(null);
    setNewGame(null);
    setNewFlatpak(false);
    setNewData(null);
    setInstallVersion(null);
    setShowVersions(false);
    setProgress(null);
  };

  const create = async () => {
    let game = newGame;
    if (!copyFrom && installVersion) {
      setProgress(null);
      try {
        game = await install.mutateAsync(installVersion);
      } catch {
        return; // shown as a toast
      } finally {
        setProgress(null);
      }
    }
    change.mutate(
      {
        action: "create",
        name: newName,
        folders: copyFrom ? { kind: "copy", profile: copyFrom } : { kind: "folders", flatpak: newFlatpak, gameDirectory: game, dataDirectory: newData },
      },
      { onSuccess: resetNew },
    );
  };
  const chosenDownload = installable.data?.find((d) => d.version === installVersion);

  const remove = async (name: string) => {
    const ok = await ask(`Delete the profile "${name}"?\n\nOnly the profile is removed. Its game and data folders stay as they are.`, {
      title: "Delete profile",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Cancel",
    });
    if (ok) change.mutate({ action: "delete", name });
  };

  const saveRename = () => {
    if (!renaming) return;
    if (renaming.to.trim() === renaming.from) return setRenaming(null);
    change.mutate({ action: "rename", from: renaming.from, to: renaming.to }, { onSuccess: () => setRenaming(null) });
  };

  return (
    <Modal title="Game profiles" onClose={onClose} busy={busy}>
      <p className="muted small profiles-intro">
        A profile pairs a Vintage Story installation with a data folder containing its own mods,
        worlds and settings. Use profiles to keep different game versions apart. To swap mods in one install use Modlists, and
        to tie mods to a world use Worlds.
      </p>
      <ul className="profile-list" aria-label="Profiles">
        {names.map((name) => {
          const active = name === s.activeProfile;
          const stored = s.profiles.find((p) => p.name === name);
          const isRenaming = renaming?.from === name;
          return (
            <li key={name} className={`profile-row${active ? " active" : ""}`}>
              <div className="profile-row-main">
                {isRenaming ? (
                  <form
                    className="profile-rename"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveRename();
                    }}
                  >
                    <input
                      type="text"
                      aria-label={`New name for ${name}`}
                      value={renaming.to}
                      autoFocus
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setRenaming({ from: name, to: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.stopPropagation();
                          setRenaming(null);
                        }
                      }}
                    />
                    <button type="submit" className="primary" disabled={!renaming.to.trim() || busy}><Icon name="save" />Save</button>
                    <button type="button" onClick={() => setRenaming(null)}><Icon name="close" />Cancel</button>
                  </form>
                ) : (
                  <div className="profile-name">
                    <span className={active ? "profile-dot" : "profile-dot inactive"} aria-hidden="true" />
                    <strong>{name}</strong>
                    {versions[name] && <span className="muted small">Vintage Story {versions[name]}</span>}
                    {active && <span className="badge">Active</span>}
                  </div>
                )}
                {!isRenaming && (
                  <div className="profile-actions">
                    {!active && (
                      <button type="button" className="primary" disabled={busy} onClick={() => change.mutate({ action: "switch", name })}>
                        <Icon name="swap" />Switch to
                      </button>
                    )}
                    <button type="button" className="icon-button" title="Rename" aria-label={`Rename ${name}`} disabled={busy} onClick={() => setRenaming({ from: name, to: name })}>
                      <Icon name="edit" />
                    </button>
                    <button type="button" className="icon-button" title="Duplicate" aria-label={`Duplicate ${name}`} disabled={busy} onClick={() => duplicate(name)}>
                      <Icon name="copy" />
                    </button>
                    {!active && (
                      <button type="button" className="icon-button" title="Delete" aria-label={`Delete ${name}`} disabled={busy} onClick={() => remove(name)}>
                        <Icon name="trash" />
                      </button>
                    )}
                  </div>
                )}
              </div>
              {active ? (
                <dl className="profile-folders">
                  <dt>Game folder</dt>
                  <dd>
                    <span className="profile-path" title={env.gameDir?.path}>{env.flatpak ? "Vintage Story (Flatpak)" : env.gameDir?.path ?? "Not found"}</span>
                    {env.flatpakAvailable && (!env.settings.useFlatpak || env.settings.customShortcutPath) && <button type="button" className="link-button small" disabled={busy} onClick={() => flatpak.mutate()}>Use Flatpak{env.settings.customShortcutPath ? " and clear shortcut" : ""}</button>}
                    <button type="button" className="link-button small" disabled={busy} onClick={() => pick("Choose the Vintage Story game folder", env.gameDir?.path, (p) => setGame.mutate(p))}>
                      Change…
                    </button>
                  </dd>
                  <dt>Data folder</dt>
                  <dd>
                    <span className="profile-path" title={env.dataDir?.path}>{env.dataDir?.path ?? "Not found"}</span>
                    <button type="button" className="link-button small" disabled={busy} onClick={() => pick("Choose the Vintage Story data folder", env.dataDir?.path, (p) => setData.mutate(p))}>
                      Change…
                    </button>
                  </dd>
                </dl>
              ) : (
                <dl className="profile-folders muted">
                  <dt>Game folder</dt>
                  <dd><span className="profile-path" title={stored?.gameDirectory ?? undefined}>{stored?.useFlatpak ? "Vintage Story (Flatpak)" : stored?.gameDirectory ?? "Found automatically"}</span></dd>
                  <dt>Data folder</dt>
                  <dd><span className="profile-path" title={stored?.dataDirectory ?? undefined}>{stored?.dataDirectory ?? "Found automatically"}</span></dd>
                </dl>
              )}
            </li>
          );
        })}
      </ul>
      <form
        className="profile-create"
        onSubmit={(e) => {
          e.preventDefault();
          if (newName.trim()) create();
        }}
      >
        <h3>New profile</h3>
        <div className="profile-create-row">
          <input autoFocus={mode === "create" || mode === "duplicate" || mode === "install"} ref={nameInput} type="text" placeholder="Profile name" aria-label="New profile name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button type="submit" className="primary" disabled={!newName.trim() || busy || (showVersions && !installVersion && !copyFrom)}>
            <Icon name={installVersion && !copyFrom ? "download" : "plus"} />{installVersion && !copyFrom ? "Install, create and switch" : "Create and switch"}
          </button>
        </div>
        {copyFrom ? (
          <p className="muted small profile-create-note">
            A copy of {copyFrom}, using the same game and data folders.{" "}
            <button type="button" className="link-button small" onClick={() => setCopyFrom(null)}>Pick folders instead</button>
          </p>
        ) : (
          <dl className="profile-folders profile-create-folders">
            <dt>Game folder</dt>
            <dd>
              <span className="profile-path" title={installVersion ? undefined : newGame ?? env.gameDir?.path}>
                {installVersion
                  ? `Download Vintage Story ${installVersion}${chosenDownload?.size ? ` (${chosenDownload.size})` : ""}`
                  : newFlatpak || (!newGame && env.flatpak) ? "Vintage Story (Flatpak)" : newGame ?? `Same as now${env.gameVersion ? ` (Vintage Story ${env.gameVersion})` : ""}`}
              </span>
              <button
                type="button"
                className="link-button small"
                disabled={busy}
                onClick={() => pick("Choose the game folder for the new profile", newGame ?? env.gameDir?.path, (p) => {
                  setNewFlatpak(false);
                  setNewGame(p);
                  setInstallVersion(null);
                  setShowVersions(false);
                })}
              >
                Choose…
              </button>
              {env.flatpakAvailable && !newFlatpak && <button type="button" className="link-button small" disabled={busy} onClick={() => {
                setNewGame(null);
                setNewFlatpak(true);
                setInstallVersion(null);
                setShowVersions(false);
              }}>Use Flatpak</button>}
              {canInstall && !showVersions && (
                <button type="button" className="link-button small" disabled={busy} onClick={() => { setNewFlatpak(false); setShowVersions(true); }}>Install a version…</button>
              )}
              {(newFlatpak || newGame || installVersion || showVersions) && (
                <button
                  type="button"
                  className="link-button small"
                  disabled={busy}
                  onClick={() => {
                    setNewGame(null);
                    setNewFlatpak(false);
                    setInstallVersion(null);
                    setShowVersions(false);
                  }}
                >
                  Use the current one
                </button>
              )}
            </dd>
            {showVersions && (
              <>
                <dt>Version</dt>
                <dd>
                  {installable.isPending ? (
                    <span className="muted">Getting the list of versions…</span>
                  ) : installable.isError ? (
                    <span className="error-text">{String(installable.error)}</span>
                  ) : (
                    <select aria-label="Game version to install" value={installVersion ?? ""} disabled={busy} onChange={(e) => setInstallVersion(e.target.value || null)}>
                      <option value="">Pick a version…</option>
                      {installable.data?.map((d) => (
                        <option key={d.version} value={d.version}>
                          {d.version}{d.prerelease ? " (pre-release)" : ""}
                        </option>
                      ))}
                    </select>
                  )}
                </dd>
              </>
            )}
            <dt>Data folder</dt>
            <dd>
              <span className="profile-path" title={newData ?? undefined}>{newData ?? "A new, empty folder named after the profile"}</span>
              <button type="button" className="link-button small" onClick={() => pick("Choose the data folder for the new profile", newData ?? env.dataDir?.path, setNewData)}>
                Choose…
              </button>
              {newData && <button type="button" className="link-button small" onClick={() => setNewData(null)}>Make a new one</button>}
            </dd>
          </dl>
        )}
        {install.isPending && (
          <div className="profile-install-progress" role="status">
            <span className="small">{progress?.label ?? `Downloading Vintage Story ${installVersion}`}…</span>
            <progress max={100} value={progress?.percent ?? undefined} />
          </div>
        )}
      </form>
      <div className="modal-actions">
        <span className="header-spacer" />
        <button type="button" onClick={onClose} disabled={busy}><Icon name="close" />Close</button>
      </div>
    </Modal>
  );
}
