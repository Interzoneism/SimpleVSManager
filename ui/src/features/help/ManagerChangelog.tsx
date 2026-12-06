import { useMemo } from "react";
import type { ManagerReleaseNotes, ManagerUpdate } from "../../bindings";
import { useManagerReleaseNotes, useOpenUrl } from "../../api";
import { Modal } from "../modlists/Modal";
import { Icon } from "../../components/Icon";
import { useErrorToast } from "../../components/Toast";
import { linkClickHandler } from "../../lib/html";
import { markdownToHtml, releaseNotesBody } from "../../lib/markdown";

export const GITHUB_URL = "https://github.com/Interzoneism/SimpleVSManager";
export const RELEASES_URL = `${GITHUB_URL}/releases`;

/** The manager's own release notes, newest first. */
function Releases({ releases, empty }: { releases: ManagerReleaseNotes[]; empty: string }) {
  const openUrl = useOpenUrl();
  useErrorToast(openUrl.error);
  const onClick = useMemo(() => linkClickHandler((url) => openUrl.mutate(url)), [openUrl]);
  if (releases.length === 0) return <p className="muted">{empty}</p>;
  return (
    <div className="manager-changelog" onClick={onClick}>
      {releases.map((r) => {
        const body = r.notes ? releaseNotesBody(r.notes) : "";
        return (
          <section key={r.version}>
            {releases.length > 1 && <h3>{r.version}</h3>}
            {body
              ? <div className="manager-changelog-notes" dangerouslySetInnerHTML={{ __html: markdownToHtml(body) }} />
              : <p className="muted">No notes.</p>}
          </section>
        );
      })}
    </div>
  );
}

function ReleasesLink() {
  const openUrl = useOpenUrl();
  return (
    <button type="button" className="link-button" onClick={() => openUrl.mutate(RELEASES_URL)} title={RELEASES_URL}>
      <Icon name="external" />All releases on GitHub
    </button>
  );
}

/**
 * The update offer: what changed in every version between the running one and the new one,
 * so the user sees what they are updating to before it happens.
 */
export function ManagerUpdateDialog({ update, current, onInstall, onClose }: {
  update: ManagerUpdate;
  current?: string;
  onInstall: () => void;
  onClose: () => void;
}) {
  const openUrl = useOpenUrl();
  useErrorToast(openUrl.error);
  const count = update.releases.length;
  return (
    <Modal title={`Simple VS Manager ${update.version} is available`} onClose={onClose}>
      <p className="muted small manager-changelog-from">
        {current ? `You have ${current}. ` : ""}
        {count > 1 ? `What changed in the ${count} versions since then:` : "What changed:"}
      </p>
      <Releases releases={update.releases} empty="This release has no notes." />
      <div className="modal-actions">
        <ReleasesLink />
        <span className="header-spacer" />
        <button type="button" onClick={onClose}><Icon name="close" />Later</button>
        {update.canInstall ? (
          <button type="button" className="primary" onClick={onInstall}><Icon name="download" />Update and restart</button>
        ) : update.pageUrl ? (
          <button type="button" className="primary" onClick={() => openUrl.mutate(update.pageUrl!)}>
            <Icon name="external" />Open the download page
          </button>
        ) : null}
      </div>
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
      {notes.data && <Releases releases={notes.data.releases} empty={`No release notes for ${notes.data.current} yet.`} />}
      <div className="modal-actions">
        <ReleasesLink />
        <span className="header-spacer" />
        <button type="button" className="primary" onClick={onClose}><Icon name="close" />Close</button>
      </div>
    </Modal>
  );
}
