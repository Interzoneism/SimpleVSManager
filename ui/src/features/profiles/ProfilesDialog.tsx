import { useRef, useState } from "react";
import { ask, open } from "@tauri-apps/plugin-dialog";
import type { DetectedEnvironment } from "../../bindings";
import { useChangeProfile, useSetDataDirectory, useSetGameDirectory } from "../../api";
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
export function ProfilesDialog({ env, onClose }: { env: DetectedEnvironment; onClose: () => void }) {
  const change = useChangeProfile();
  const setGame = useSetGameDirectory();
  const setData = useSetDataDirectory();
  useErrorToast(change.error ?? setGame.error ?? setData.error);
  const s = env.settings;
  const names = profileNames(env);
  const busy = change.isPending || setGame.isPending || setData.isPending;
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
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

  const create = () =>
    change.mutate({ action: "create", name: newName, copyFrom: copyFrom || null }, {
      onSuccess: () => {
        setNewName("");
        setCopyFrom("");
      },
    });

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
        Each profile has its own game folder, data folder and game version, for keeping separate Vintage Story installs apart.
        To switch between sets of mods in one install, use Modlists instead.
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
                    <span className="profile-path" title={env.gameDir?.path}>{env.gameDir?.path ?? "Not found"}</span>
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
                  <dd><span className="profile-path" title={stored?.gameDirectory ?? undefined}>{stored?.gameDirectory ?? "Found automatically"}</span></dd>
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
          <input ref={nameInput} type="text" placeholder="Profile name" aria-label="New profile name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <select aria-label="Folders for the new profile" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
            <option value="">Find folders automatically</option>
            {names.map((n) => <option key={n} value={n}>Copy folders from {n}</option>)}
          </select>
          <button type="submit" className="primary" disabled={!newName.trim() || busy}><Icon name="plus" />Create and switch</button>
        </div>
      </form>
      <div className="modal-actions">
        <span className="header-spacer" />
        <button type="button" onClick={onClose} disabled={busy}><Icon name="close" />Close</button>
      </div>
    </Modal>
  );
}
