import { useEffect, useState } from "react";
import { commands, events, type LaunchProgress } from "../../bindings";
import { Modal } from "../modlists/Modal";
import { Icon } from "../../components/Icon";
import { toast } from "../../components/Toast";

/** How long "Vintage Story is starting" stays up after the game was started. */
const STARTED_MS = 1500;

/** Follows every game launch (header button, Worlds page) through its `LaunchProgress` events.
 * `null` when no launch is running. */
export function useLaunchProgress() {
  const [progress, setProgress] = useState<LaunchProgress | null>(null);
  const [backupPercent, setBackupPercent] = useState<number | null>(null);
  useEffect(() => {
    const offs: (() => void)[] = [];
    let cancelled = false;
    let hide: ReturnType<typeof setTimeout> | undefined;
    const keep = (fn: () => void) => (cancelled ? fn() : offs.push(fn));
    void events.launchProgress
      .listen(({ payload }) => {
        clearTimeout(hide);
        if (payload.stage === "running") {
          setProgress((prev) => {
            if (!prev || prev.step !== payload.step) setBackupPercent(null);
            return payload;
          });
        } else if (payload.stage === "started") {
          setProgress(payload);
          hide = setTimeout(() => setProgress(null), STARTED_MS);
        } else {
          setProgress(null);
          if (payload.stage === "cancelled") toast.info("Nothing was changed, and the game wasn't started.", { id: "launch", title: "Launch cancelled" });
        }
      })
      .then(keep);
    void events.backupProgress.listen(({ payload }) => setBackupPercent(payload.percent)).then(keep);
    return () => {
      cancelled = true;
      clearTimeout(hide);
      offs.forEach((fn) => fn());
    };
  }, []);
  return { progress, backupPercent };
}

/** The launch dialog: covers the app while the game is getting ready, with each step, a bar and
 * Cancel (until the game itself is starting). */
export function LaunchDialog({ progress: p, backupPercent }: { progress: LaunchProgress; backupPercent: number | null }) {
  const [cancelling, setCancelling] = useState(false);
  // A new launch starts with Cancel available again.
  useEffect(() => {
    if (p.step === 1) setCancelling(false);
  }, [p.step]);
  const started = p.stage === "started";
  const stepPercent = p.stepKind === "dataBackup" ? backupPercent : p.percent;
  const value = started ? 1 : (p.step - 1 + (stepPercent ?? 0) / 100) / p.total;
  const title = p.server ? `Joining "${p.server}"` : p.world ? `Starting "${p.world}"` : "Starting Vintage Story";
  return (
    <Modal title={title} onClose={() => {}} busy>
      <div className="progress-block launch-progress" aria-live="polite">
        {started ? (
          <p className="launch-started"><Icon name="check" />Vintage Story is starting.</p>
        ) : (
          <p>{cancelling ? "Cancelling…" : `${p.label}…`}{stepPercent != null && !cancelling && <span className="muted"> {Math.floor(stepPercent)}%</span>}</p>
        )}
        <progress max={1} value={Math.min(1, Math.max(0, value))} />
        {!started && <p className="muted small">Step {p.step} of {p.total}</p>}
      </div>
      <div className="modal-actions">
        {!started && p.canCancel && <span className="muted small">Cancelling removes anything half done.</span>}
        <span className="header-spacer" />
        {!started && (
          <button
            type="button"
            disabled={!p.canCancel || cancelling}
            title={p.canCancel ? undefined : "The game is already starting"}
            onClick={() => {
              setCancelling(true);
              void commands.cancelLaunch();
            }}
          >
            <Icon name="stop" />{cancelling ? "Cancelling…" : "Cancel"}
          </button>
        )}
      </div>
    </Modal>
  );
}
