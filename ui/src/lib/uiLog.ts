// Sends errors from the window's own code to the manager's log file, so a log a user sends in
// also shows problems that never reached the backend.
import { commands, type UiLogLevel } from "../bindings";

function describe(error: unknown): string {
  if (error instanceof Error) return error.stack && error.stack.includes(error.message) ? error.stack : `${error.message}\n${error.stack ?? ""}`;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/** Writes a line to the manager's log. Never throws (logging must not break the app). */
export function logToFile(level: UiLogLevel, message: string, error?: unknown) {
  const text = error === undefined ? message : `${message}: ${describe(error)}`;
  commands.logFromUi(level, text).catch(() => {});
}

/** Logs uncaught script errors and unhandled promise rejections. Call once at start. */
export function installUiErrorLogging() {
  window.addEventListener("error", (event) => {
    logToFile("error", `Script error at ${event.filename}:${event.lineno}:${event.colno}`, event.error ?? event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    logToFile("warn", "Unhandled promise rejection", event.reason);
  });
}
