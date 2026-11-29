import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";

/**
 * App-wide notifications: cards stacked in the lower-right corner. Ordinary ones time out on their
 * own (paused while hovered, focused or while the window is hidden), can be closed, and are colored
 * by kind. A toast that brings its own action button (an update, a question) stays until it is
 * closed or used, unless it sets a `duration`; `duration: null` keeps any toast up. Blocking
 * questions stay dialogs.
 */
export type ToastKind = "info" | "success" | "warning" | "error";

export interface ToastAction {
  label: string;
  icon?: IconName;
  onClick: () => void;
}

export interface ToastOptions {
  /** Showing a toast with an id that is already on screen replaces it. */
  id?: string;
  title?: string;
  /**
   * Milliseconds on screen; `null` keeps it until closed. Defaults depend on the kind; a toast with
   * its own `action` defaults to staying until closed.
   */
  duration?: number | null;
  action?: ToastAction;
  /** Called when the toast goes away, by timing out or being closed. */
  onDismiss?: () => void;
}

interface ToastEntry extends ToastOptions {
  id: string;
  kind: ToastKind;
  message: ReactNode;
  /** Bumped when the same toast is shown again, to restart its timer. */
  version: number;
  leaving: boolean;
  /** Milliseconds on screen, resolved from the options and kind; `null` = until closed. */
  timeout: number | null;
}

const DEFAULT_DURATION: Record<ToastKind, number> = { info: 5000, success: 4000, warning: 8000, error: 10000 };
const KIND_ICON: Record<ToastKind, IconName> = { info: "info", success: "check", warning: "warning", error: "alert" };
const MAX_TOASTS = 5;
const LEAVE_MS = 180;

let toasts: ToastEntry[] = [];
/** Offered on error toasts that bring no action of their own (the app sets "Open log"). */
let defaultErrorAction: ToastAction | undefined;
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Ordinary toasts time out; ones that bring their own action wait for the user. */
function timeoutFor(kind: ToastKind, options: ToastOptions): number | null {
  if (options.duration !== undefined) return options.duration;
  return options.action ? null : DEFAULT_DURATION[kind];
}

function show(kind: ToastKind, message: ReactNode, options: ToastOptions = {}): string {
  // Decided before the default "Open log" is added, so ordinary errors still time out.
  const timeout = timeoutFor(kind, options);
  if (kind === "error" && !options.action && defaultErrorAction) options = { ...options, action: defaultErrorAction };
  // The same text again (or the same id) refreshes the toast that is already up.
  const existing = toasts.find((t) => !t.leaving && (options.id ? t.id === options.id : t.kind === kind && typeof message === "string" && t.message === message));
  if (existing) {
    toasts = toasts.map((t) => (t === existing ? { ...t, ...options, id: t.id, kind, message, timeout, version: t.version + 1 } : t));
  } else {
    const id = options.id ?? `toast-${nextId++}`;
    toasts = [...toasts, { ...options, id, kind, message, timeout, version: 0, leaving: false }];
    const live = toasts.filter((t) => !t.leaving);
    if (live.length > MAX_TOASTS) {
      // Drop the oldest one that times out on its own; sticky ones stay.
      const oldest = live.find((t) => t.timeout !== null) ?? live[0];
      dismiss(oldest.id);
    }
  }
  emit();
  return existing?.id ?? toasts[toasts.length - 1].id;
}

function dismiss(id: string) {
  const entry = toasts.find((t) => t.id === id);
  if (!entry || entry.leaving) return;
  toasts = toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t));
  emit();
  entry.onDismiss?.();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id || !t.leaving);
    emit();
  }, LEAVE_MS);
}

export const toast = {
  info: (message: ReactNode, options?: ToastOptions) => show("info", message, options),
  success: (message: ReactNode, options?: ToastOptions) => show("success", message, options),
  warning: (message: ReactNode, options?: ToastOptions) => show("warning", message, options),
  error: (message: ReactNode, options?: ToastOptions) => show("error", message, options),
  dismiss,
  /** Sets the action offered on error toasts that have none (`undefined` = none). */
  setDefaultErrorAction: (action: ToastAction | undefined) => {
    defaultErrorAction = action;
  },
  /** For tests: removes every toast at once. */
  clear: () => {
    toasts = [];
    emit();
  },
};

/** Shows an error toast each time `error` changes to a new error. */
export function useErrorToast(error: { message: string } | string | null | undefined, options?: ToastOptions) {
  useEffect(() => {
    if (!error) return;
    toast.error(typeof error === "string" ? error : error.message, options);
    // Options are read when the error appears; a new options object alone shouldn't re-show it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);
}

/** Renders the toast stack. Mount once, near the app root. */
export function Toaster() {
  const list = useSyncExternalStore(subscribe, () => toasts, () => toasts);
  return createPortal(
    <section className="toaster" aria-label="Notifications">
      {list.map((t) => <ToastCard key={t.id} entry={t} />)}
    </section>,
    document.body,
  );
}

function ToastCard({ entry }: { entry: ToastEntry }) {
  const duration = entry.timeout;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [windowHidden, setWindowHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  useEffect(() => {
    const onVisibility = () => setWindowHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  const paused = hovered || focused || windowHidden;

  // The timeout runs on a JS timer, not on the progress bar's animation: with reduced motion
  // turned on (Windows "Animation effects" off) animations are disabled and would never end.
  const remaining = useRef(duration);
  useEffect(() => {
    remaining.current = duration;
  }, [duration, entry.version]);
  useEffect(() => {
    if (duration === null || entry.leaving || paused || remaining.current === null) return;
    const started = Date.now();
    const timer = setTimeout(() => dismiss(entry.id), Math.max(0, remaining.current));
    return () => {
      clearTimeout(timer);
      if (remaining.current !== null) remaining.current -= Date.now() - started;
    };
  }, [duration, entry.id, entry.version, entry.leaving, paused]);

  return (
    <div
      className={`toast toast-${entry.kind}${entry.leaving ? " leaving" : ""}`}
      role={entry.kind === "error" ? "alert" : "status"}
      aria-live={entry.kind === "error" ? "assertive" : "polite"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <span className="toast-icon" aria-hidden="true"><Icon name={KIND_ICON[entry.kind]} /></span>
      <div className="toast-body">
        {entry.title && <strong className="toast-title">{entry.title}</strong>}
        <div className="toast-message">{entry.message}</div>
        {entry.action && (
          <button
            type="button"
            className="toast-action small"
            onClick={() => {
              entry.action!.onClick();
              dismiss(entry.id);
            }}
          >
            {entry.action.icon && <Icon name={entry.action.icon} />}
            {entry.action.label}
          </button>
        )}
      </div>
      <button type="button" className="icon-button toast-close" aria-label="Close notification" title="Close" onClick={() => dismiss(entry.id)}>
        <Icon name="close" />
      </button>
      {duration !== null && !entry.leaving && (
        <span
          key={entry.version}
          className="toast-timer"
          aria-hidden="true"
          style={{ animationDuration: `${duration}ms`, animationPlayState: paused ? "paused" : "running" }}
        />
      )}
    </div>
  );
}
