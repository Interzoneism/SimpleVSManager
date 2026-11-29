import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { ContextMenuProvider } from "./components/ContextMenu";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { toast } from "./components/Toast";
import { commands } from "./bindings";
import { installUiErrorLogging } from "./lib/uiLog";
import "./theme/theme.css";
import "./styles.css";

installUiErrorLogging();
// Every error is in the log; an error toast without its own action offers to open it.
toast.setDefaultErrorAction({ label: "Open log", icon: "lists", onClick: () => void commands.openKnownFolder("appLogFile") });

window.addEventListener("contextmenu", (event) => event.preventDefault(), { capture: true });

const queryClient = new QueryClient({
  defaultOptions: {
    // Data comes from the local backend, not a flaky network: no refetch-on-focus churn.
    queries: { refetchOnWindowFocus: false, retry: false, staleTime: Infinity },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <ContextMenuProvider><App /></ContextMenuProvider>
      </ErrorBoundary>
    </QueryClientProvider>
  </React.StrictMode>,
);
