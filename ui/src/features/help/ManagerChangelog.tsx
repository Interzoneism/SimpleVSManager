import { useMemo } from "react";
import type { ManagerChangelog } from "../../bindings";
import { useManagerReleaseNotes, useOpenUrl } from "../../api";
import { Modal } from "../modlists/Modal";
import { Icon } from "../../components/Icon";
import { useErrorToast } from "../../components/Toast";
import { linkClickHandler } from "../../lib/html";
import { markdownToHtml, releaseNotesBody } from "../../lib/markdown";

export const GITHUB_URL = "https://github.com/Interzoneism/SimpleVSManager";
export const RELEASES_URL = `${GITHUB_URL}/releases`;

/** The manager's own release notes, newest first. */
function Releases({ log }: { log: ManagerChangelog }) {
  const openUrl = useOpenUrl();
  useErrorToast(openUrl.error);
  const onClick = useMemo(() => linkClickHandler((url) => openUrl.mutate(url)), [openUrl]);
  if (log.releases.length === 0) return <p className="muted">No release notes for {log.current} yet.</p>;
  return (
    <div className="manager-changelog" onClick={onClick}>
      {log.releases.map((r) => {
        const body = r.notes ? releaseNotesBody(r.notes) : "";
        return (
          <section key={r.version}>
            {log.releases.length > 1 && <h3>{r.version}</h3>}
            {body
              ? <div className="manager-changelog-notes" dangerouslySetInnerHTML={{ __html: markdownToHtml(body) }} />
              : <p className="muted">No notes.</p>}
          </section>
        );
      })}
    </div>
  );
}

function Actions({ onClose }: { onClose: () => void }) {
  const openUrl = useOpenUrl();
  return (
    <div className="modal-actions">
      <button type="button" className="link-button" onClick={() => openUrl.mutate(RELEASES_URL)} title={RELEASES_URL}>
        <Icon name="external" />All releases on GitHub
      </button>
      <span className="header-spacer" />
      <button type="button" className="primary" onClick={onClose}><Icon name="close" />Close</button>
    </div>
  );
}

/** Shown once on the first run after the manager updated itself. */
export function ManagerChangelogDialog({ log, onClose }: { log: ManagerChangelog; onClose: () => void }) {
  return (
    <Modal title={`What's new in Simple VS Manager ${log.current}`} onClose={onClose}>
      {log.previous && <p className="muted small manager-changelog-from">Updated from {log.previous}.</p>}
      <Releases log={log} />
      <Actions onClose={onClose} />
    </Modal>
  );
}

/** Help's "What's new": the running version's notes, fetched on open. */
export function CurrentReleaseNotesDialog({ version, onClose }: { version?: string; onClose: () => void }) {
  const notes = useManagerReleaseNotes(true);
  return (
    <Modal title={`What's new in Simple VS Manager${version ? ` ${version}` : ""}`} onClose={onClose}>
      {notes.isPending && <p className="muted">Loading release notes…</p>}
      {notes.isError && <p className="error-text">{notes.error.message}</p>}
      {notes.data && <Releases log={notes.data} />}
      <Actions onClose={onClose} />
    </Modal>
  );
}
