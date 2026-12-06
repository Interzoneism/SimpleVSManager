import { useMemo, useState } from "react";
import type { ConfigCandidate } from "../../bindings";
import { useLinkModConfig, useMods } from "../../api";
import { Icon } from "../../components/Icon";
import { useErrorToast } from "../../components/Toast";
import { Modal } from "../modlists/Modal";

/** What the file is matched to now, in words. */
export function describeMatch(c: ConfigCandidate): string {
  const mod = c.modName ?? (c.modId ? `${c.modId} (not installed)` : null);
  if (c.linked) return mod ? `Linked by you to ${mod}` : "Linked by you to no mod";
  return mod ? `Matched automatically to ${mod}` : "No matching mod";
}

/** Picks the mod a config file belongs to, when the automatic match is missing or wrong. */
export function LinkModDialog({ file, onClose }: { file: ConfigCandidate; onClose: () => void }) {
  const mods = useMods(true);
  const link = useLinkModConfig();
  useErrorToast(link.error);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(file.modId);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    return (mods.data?.mods ?? [])
      .filter((m) => m.modId && !seen.has(m.modId.toLowerCase()) && seen.add(m.modId.toLowerCase()))
      .filter((m) => !q || m.modId.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))
      .sort((a, b) => (a.name || a.modId).localeCompare(b.name || b.modId, undefined, { sensitivity: "base" }));
  }, [mods.data, query]);

  const run = (change: Parameters<typeof link.mutate>[0]["change"]) =>
    link.mutate({ relativePath: file.relativePath, change }, { onSuccess: onClose });
  const unchanged = file.linked && picked?.toLowerCase() === file.modId?.toLowerCase();

  return (
    <Modal title="Link config file to a mod" onClose={onClose} busy={link.isPending}>
      <p className="cfg-link-file"><Icon name="config" size={15} /><strong>{file.relativePath}</strong></p>
      <p className="muted small">{describeMatch(file)}. Your choice is kept until you change it, and is used when saving modlists too.</p>
      <input
        type="search"
        className="search"
        placeholder="Find an installed mod"
        aria-label="Find an installed mod"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {mods.isPending && <p className="muted">Loading mods…</p>}
      {mods.isError && <p className="error-text">{mods.error.message}</p>}
      {mods.isSuccess && list.length === 0 && <p className="muted small">No installed mods match.</p>}
      <ul className="modlist-rows cfg-link-list" role="listbox" aria-label="Installed mods">
        {list.map((m) => {
          const on = picked?.toLowerCase() === m.modId.toLowerCase();
          return (
            <li
              key={m.modId}
              role="option"
              aria-selected={on}
              tabIndex={0}
              className={`modlist-row single${on ? " selected" : ""}`}
              onClick={() => setPicked(m.modId)}
              onDoubleClick={() => run({ action: "mod", modId: m.modId })}
              onKeyDown={(e) => e.key === "Enter" && setPicked(m.modId)}
            >
              <span className="modlist-name">{m.name || m.modId}</span>
              <span className="muted small">{m.modId}</span>
            </li>
          );
        })}
      </ul>
      <div className="modal-actions">
        <button type="button" disabled={link.isPending || (file.linked && !file.modId)} onClick={() => run({ action: "noMod" })}>
          <Icon name="close" />Belongs to no mod
        </button>
        {file.linked && (
          <button type="button" disabled={link.isPending} onClick={() => run({ action: "automatic" })}>
            <Icon name="reset" />Match automatically
          </button>
        )}
        <span className="header-spacer" />
        <button type="button" onClick={onClose} disabled={link.isPending}>Cancel</button>
        <button type="button" className="primary" disabled={!picked || unchanged || link.isPending} onClick={() => picked && run({ action: "mod", modId: picked })}>
          <Icon name="check" />{link.isPending ? "Linking…" : "Link"}
        </button>
      </div>
    </Modal>
  );
}
