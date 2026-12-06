import { useCallback, useState, type ReactNode } from "react";
import type { InstallLink, UpdateProgress } from "../../bindings";
import { useInstallLinks, useInstallMod, useModDbDetails, useMods, useUpdateMods, useUpdateProgress } from "../../api";
import { Modal } from "../modlists/Modal";
import { Icon } from "../../components/Icon";
import { toast } from "../../components/Toast";
import { progressLabel } from "../mods/InstalledMods";
import { summarizeVersions } from "../mods/UpdateDialog";

/**
 * Asks before installing a mod from a 1-click install link on the Mod DB
 * (`vintagestorymodinstall://modid@version`). Links that arrive while one is open wait their turn.
 */
export function InstallLinkDialogs({ enabled }: { enabled: boolean }) {
  const { link, next } = useInstallLinks();
  if (!link) return null;
  // Keyed so each link starts with fresh mutations.
  return <InstallLinkDialog key={`${link.modId}@${link.version ?? ""}`} link={link} enabled={enabled} onDone={next} />;
}

function InstallLinkDialog({ link, enabled, onDone }: { link: InstallLink; enabled: boolean; onDone: () => void }) {
  const details = useModDbDetails(link.modId);
  const mods = useMods(enabled);
  const install = useInstallMod();
  const update = useUpdateMods();
  const [progress, setProgress] = useState<string | null>(null);

  const id = link.modId.toLowerCase();
  const installed = mods.data?.mods.find((m) => m.modId.toLowerCase() === id) ?? null;
  const info = details.data?.info ?? null;
  const name = info?.name ?? installed?.name ?? link.modId;
  const latest = info?.latestCompatibleIndex != null ? info.releases[info.latestCompatibleIndex] : null;
  const release = link.version
    ? (info?.releases.find((r) => r.version === link.version) ?? null)
    : latest;
  const busy = install.isPending || update.isPending;
  const error = install.error ?? update.error;

  const onProgress = useCallback(
    (p: UpdateProgress) => {
      if (p.key === `install:${link.modId}` || p.key === installed?.key) setProgress(progressLabel(p));
    },
    [link.modId, installed?.key],
  );
  useUpdateProgress(onProgress);

  const done = (verb: string, version: string) => {
    toast.success(`${verb} ${name} ${version}.`, { title: "Mod installed" });
    onDone();
  };
  const run = () => {
    if (!release) return;
    if (installed) {
      update.mutate([{ key: installed.key, version: release.version }], {
        onSuccess: (report) => {
          if (report.outcomes.every((o) => o.ok)) done("Switched to", release.version);
        },
      });
    } else {
      install.mutate({ modId: info?.modId ?? link.modId, version: release.version }, { onSuccess: () => done("Installed", release.version) });
    }
  };
  const updateFailure = update.data?.outcomes.find((o) => !o.ok)?.message ?? (update.data?.outcomes.some((o) => !o.ok) ? "The install failed." : null);

  const sameVersion = !!installed && !!release && installed.version === release.version;
  let body: ReactNode;
  let action: string | null = null;
  if (!enabled) {
    body = <p>Set your Vintage Story data folder in Settings first, then click the link again.</p>;
  } else if (details.isPending || mods.isPending) {
    body = <p className="muted">Looking up {link.modId} on the Mod DB…</p>;
  } else if (details.isError || !info) {
    body = <p className="error-text">{details.error?.message ?? details.data?.error ?? `Couldn't find ${link.modId} on the Mod DB.`}</p>;
  } else if (!release) {
    body = link.version
      ? <p className="warn-text">Version {link.version} of {name} isn't on the Mod DB.</p>
      : <p className="warn-text">{name} has no release for your game version.</p>;
  } else if (sameVersion) {
    body = <p>{name} {release.version} is already installed.</p>;
  } else {
    body = installed ? (
      <p>You have {name} {installed.version ?? "(unknown version)"} installed. Replace it with {release.version}?</p>
    ) : (
      <p>Install {name} {release.version}{info.author ? <> by {info.author}</> : null}?</p>
    );
    action = installed ? `Switch to ${release.version}` : `Install ${release.version}`;
  }

  return (
    <Modal title="Install from the Mod DB" onClose={onDone} busy={busy}>
      {body}
      {action && release && !release.compatible && (
        <p className="notice warn-text small">
          {release.version} is tagged for {summarizeVersions(release.gameVersions)}, not your target game version.
        </p>
      )}
      {action && !installed && <p className="muted small">Its dependencies aren't installed with it. The Installed mods page offers to fix missing ones.</p>}
      {(error || updateFailure) && <p className="error-text small">{error?.message ?? updateFailure}</p>}
      <div className="modal-actions">
        <span className="header-spacer" />
        <button type="button" disabled={busy} onClick={onDone}>{action ? "Cancel" : "Close"}</button>
        {action && (
          <button type="button" className="primary" disabled={busy} onClick={run}>
            <Icon name="download" />{busy ? (progress ?? "Installing…") : action}
          </button>
        )}
      </div>
    </Modal>
  );
}
