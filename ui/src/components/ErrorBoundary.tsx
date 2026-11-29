import { Component, type ErrorInfo, type ReactNode } from "react";
import { commands } from "../bindings";
import { logToFile } from "../lib/uiLog";

/**
 * Catches a crash while drawing the window: logs it with the component stack and shows a
 * way out (open the log, reload) instead of an empty window.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logToFile("error", `The window crashed: ${error.message}\nComponents:${info.componentStack ?? ""}`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash-screen" role="alert">
        <h1>Something went wrong</h1>
        <p>{this.state.error.message}</p>
        <p>The details were written to the log. Please attach it if you report this.</p>
        <div className="crash-actions">
          <button type="button" onClick={() => void commands.openKnownFolder("appLogFile")}>Open today's log</button>
          <button type="button" className="primary" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
