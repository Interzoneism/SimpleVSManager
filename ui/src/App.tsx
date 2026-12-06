import { Activity, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useAppInfo, useEnvironment, useLaunchGame, useManagerUpdate,
  queryKeys, useInstallManagerUpdate, useOpenKnownFolder } from "./api";
import { ModBrowser } from "./features/browser/ModBrowser";
import { builder, useBuilder } from "./features/browser/builderStore";
import { ROW_SIZES, useRowSizePreference, type RowSize } from "./features/mods/ModTable";
import { SetupOverview } from "./features/setup/SetupOverview";
import { InstalledMods } from "./features/mods/InstalledMods";
import { Modlists } from "./features/modlists/Modlists";
import { Worlds } from "./features/worlds/Worlds";
import { Servers } from "./features/servers/Servers";
import { ConfirmMods } from "./features/usage/ConfirmMods";
import { ConfigEditor } from "./features/configs/ConfigEditor";
import { HelpDialog } from "./features/help/HelpDialog";
import { InstallLinkDialogs } from "./features/installLinks/InstallLinkDialog";
import { CurrentReleaseNotesDialog, ManagerUpdateDialog } from "./features/help/ManagerChangelog";
import { LaunchDialog, useLaunchProgress } from "./features/launch/LaunchDialog";
import { ProfilesDialog } from "./features/profiles/ProfilesDialog";
import { Icon, type IconName } from "./components/Icon";
import { toast, Toaster, useErrorToast } from "./components/Toast";
import { useLayoutPreference } from "./components/SplitWorkspace";
import { MenuBar } from "./components/MenuBar";
import { useContextMenu, useDismissContextMenu, type MenuAction } from "./components/ContextMenu";

// Memoized so a hidden page doesn't re-render whenever the app shell does (tab switches etc.).
const InstalledModsPage = memo(InstalledMods);
const ModlistsPage = memo(Modlists);
const WorldsPage = memo(Worlds);
const ServersPage = memo(Servers);
const ModBrowserPage = memo(ModBrowser);
const ConfigEditorPage = memo(ConfigEditor);
const SetupOverviewPage = memo(SetupOverview);

type Tab = "mods" | "modlists" | "worlds" | "servers" | "browse" | "configs" | "settings";
const pages: Record<Tab, { title: string; icon: IconName }> = {
  mods: { title: "Installed mods", icon: "library" },
  modlists: { title: "Modlists", icon: "lists" },
  worlds: { title: "Worlds", icon: "globe" },
  servers: { title: "Multiplayer servers", icon: "community" },
  browse: { title: "Browse the Mod DB", icon: "compass" },
  configs: { title: "Mod configs", icon: "config" },
  settings: { title: "Settings", icon: "settings" },
};
// The sidebar's main tabs, then (after a small gap) the ones that can be hidden from its menu.
const primaryTabs: Tab[] = ["mods", "browse", "configs"];
const secondaryTabs: Tab[] = ["modlists", "worlds", "servers"];
/** Installed mods is always shown; the rest can be hidden by right-clicking the sidebar. */
const tabOrder: Tab[] = [...primaryTabs, ...secondaryTabs, "settings"];
const hideableTabs: Tab[] = ["browse", "configs", ...secondaryTabs];

function parseHidden(saved: string): ReadonlySet<Tab> {
  try {
    const list: unknown = JSON.parse(saved);
    if (Array.isArray(list)) return new Set(hideableTabs.filter((t) => list.includes(t)));
  } catch {
    // Show every tab when the saved value is unreadable.
  }
  return new Set();
}

export default function App() {
  const appInfo = useAppInfo();
  const env = useEnvironment();
  const launch = useLaunchGame();
  const launchProgress = useLaunchProgress();
  // While the game is being started the rest of the app is locked (covered and not focusable).
  const locked = !!launchProgress.progress;
  const [tab, setTab] = useState<Tab>("mods");
  const [sidebarCollapsed, setSidebarCollapsed] = useLayoutPreference<boolean>("sidebar", false);
  const [hiddenSaved, setHiddenSaved] = useLayoutPreference<string>("sidebar-hidden-tabs", "[]");
  const hidden = parseHidden(hiddenSaved);
  const openMenu = useContextMenu();
  // The menu stays open while several tabs are toggled, so its actions read the latest values.
  const latest = useRef({ hiddenSaved, tab });
  latest.current = { hiddenSaved, tab };
  const toggleHidden = (value: Tab) => {
    const next = new Set(parseHidden(latest.current.hiddenSaved));
    if (next.has(value)) next.delete(value);
    else next.add(value);
    const saved = JSON.stringify(hideableTabs.filter((t) => next.has(t)));
    latest.current.hiddenSaved = saved;
    setHiddenSaved(saved);
    // Hiding the open page goes back to Installed mods.
    if (next.has(value) && latest.current.tab === value) setTab("mods");
  };
  const tabVisibilityActions = () => hideableTabs.map((t) => ({
    label: "Show " + pages[t].title,
    checked: !hidden.has(t),
    keepOpen: true,
    run: () => toggleHidden(t),
  }));
  const sidebarMenu = (event: ReactMouseEvent<HTMLElement>) =>
    openMenu(event, "Sidebar tabs", [tabVisibilityActions()]);
  const shownPrimary = primaryTabs.filter((t) => !hidden.has(t));
  const shownSecondary = secondaryTabs.filter((t) => !hidden.has(t));
  const managerUpdate = useManagerUpdate();
  const [droppedFile, setDroppedFile] = useState<string | null>(null);
  const clearDropped = useCallback(() => setDroppedFile(null), []);
  // A new object each time, so asking for the same mod again still selects its file.
  const [configMod, setConfigMod] = useState<{ modId: string } | null>(null);
  const [help, setHelp] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  // Help's "What's new": the running version's release notes.
  const [releaseNotes, setReleaseNotes] = useState(false);
  // The update offer with the notes of every version up to the new one.
  const [updateDialog, setUpdateDialog] = useState(false);
  const editConfig = useCallback((modId: string) => {
    setConfigMod({ modId });
    setTab("configs");
  }, []);
  // Pages stay mounted (hidden) once visited, so switching back is instant and keeps their
  // scroll, search and selection. Each page starts at the top of the shared scroll area.
  const [visited, setVisited] = useState<ReadonlySet<Tab>>(() => new Set([tab]));
  if (!visited.has(tab)) setVisited(new Set([...visited, tab]));
  const browse = useCallback(() => setTab("browse"), []);
  const main = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    main.current?.scrollTo?.(0, 0);
  }, [tab]);

  // Dropping a modlist (.json or .pdf) anywhere opens it on the Modlists tab.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void getCurrentWebview()
      .onDragDropEvent((e) => {
        if (e.payload.type !== "drop") return;
        const file = e.payload.paths.find((p) => /\.(json|pdf)$/i.test(p));
        if (file) {
          setDroppedFile(file);
          setTab("modlists");
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const dataReady = !!env.data?.dataDir?.exists;

  // Theme: palettes are CSS variables; 2.x custom colors are applied inline.
  const theme = env.data?.settings.theme ?? "darkVs";
  const palette = env.data?.settings.customPalette;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const applied: string[] = [];
    if (theme === "custom" && palette) {
      for (const [k, v] of Object.entries(palette)) {
        if (k.startsWith("--palette-") && v) {
          root.style.setProperty(k, v);
          applied.push(k);
        }
      }
    }
    return () => applied.forEach((k) => root.style.removeProperty(k));
  }, [theme, palette]);
  useErrorToast(launch.error, { title: "Couldn't launch Vintage Story" });
  // A new manager version: a toast, once per run, until closed. "See what's new" opens the
  // notes of every version since the running one, with "Update and restart" (downloads it,
  // checks its signature and restarts) or, where it can't update itself, the download page.
  const update = managerUpdate.data;
  const installUpdate = useInstallManagerUpdate();
  useErrorToast(installUpdate.error, { title: "Couldn't update Simple VS Manager" });
  const startUpdate = () => {
    if (!update) return;
    setUpdateDialog(false);
    toast.info(`Downloading Simple VS Manager ${update.version}. It restarts when done.`, { id: "manager-update", title: "Updating", duration: null });
    installUpdate.mutate();
  };
  useEffect(() => {
    if (!update) return;
    toast.info(`Simple VS Manager ${update.version} is available.`, {
      id: "manager-update",
      title: "Update available",
      duration: null,
      action: { label: "See what's new", icon: "info", onClick: () => setUpdateDialog(true) },
    });
  }, [update?.version]);
  const shortcut = env.data?.settings.customShortcutPath;
  const canLaunch = !!shortcut || (!!env.data?.gameExecutable && dataReady);

  const queryClient = useQueryClient();
  const openFolder = useOpenKnownFolder();
  useErrorToast(openFolder.error);
  const dismissMenu = useDismissContextMenu();
  const builderOpen = useBuilder().open;
  const installedRows = useRowSizePreference("installed-row-size", "medium");
  const modlistRows = useRowSizePreference("modlist-mods-row-size", "small");
  const builderRows = useRowSizePreference("builder-row-size", "small");
  const rowSize = tab === "mods" ? installedRows : tab === "modlists" ? modlistRows : tab === "browse" && builderOpen ? builderRows : null;
  const isMac = env.data ? env.data.os === "macos" : navigator.platform.startsWith("Mac");
  const shortcutFor = (key: string) => isMac ? "⌘" + key.replace("Shift+", "⇧") : "Ctrl+" + key;
  const keyShortcut = (key: string) => (isMac ? "Meta+" : "Control+") + key;

  function activeControl<T extends HTMLElement>(selector: string) {
    return [...(main.current?.querySelectorAll<T>(selector) ?? [])].find((node) => node.getClientRects().length > 0);
  }

  function focusSearch() {
    activeControl<HTMLInputElement>('input[type="search"]:enabled')?.focus();
  }

  function refreshPage() {
    const button = activeControl<HTMLButtonElement>("[data-page-refresh]");
    if (button && (!button.disabled || tab !== "mods" || !env.data?.settings.offlineMode)) {
      button.click();
      return;
    }
    const keys = {
      mods: [queryKeys.mods],
      browse: [queryKeys.browse],
      modlists: [queryKeys.modlists, ["onlineModlists"]],
      worlds: [queryKeys.worlds],
      servers: [queryKeys.savedServers],
      configs: [["modConfigs"], ["modConfig"]],
      settings: [queryKeys.environment],
    };
    void Promise.all(keys[tab].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  }

  const searchAction: MenuAction = {
    label: "Find on this page", shortcut: shortcutFor("F"), keyShortcut: keyShortcut("F"),
    disabled: tab === "settings" || !dataReady, run: focusSearch,
  };
  const refreshAction: MenuAction = { label: "Refresh this page", shortcut: "F5", keyShortcut: "F5", run: refreshPage };
  const sidebarAction: MenuAction = {
    label: sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
    shortcut: shortcutFor("B"), keyShortcut: keyShortcut("B"),
    run: () => setSidebarCollapsed(!sidebarCollapsed),
  };
  const helpAction: MenuAction = { label: "Help", shortcut: "F1", keyShortcut: "F1", run: () => setHelp(true) };
  const launchAction: MenuAction = {
    label: "Launch Vintage Story", shortcut: shortcutFor("Shift+L"), keyShortcut: keyShortcut("Shift+L"),
    disabled: !canLaunch || launch.isPending, run: () => launch.mutate(),
  };

  function pageAction(value: Tab): MenuAction {
    const number = String(tabOrder.indexOf(value) + 1);
    return { label: pages[value].title, shortcut: shortcutFor(number), keyShortcut: keyShortcut(number), run: () => setTab(value) };
  }

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;

      const key = event.key.toLowerCase();
      const modified = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      let action: MenuAction | undefined;
      if (modified && event.shiftKey && key === "l") action = launchAction;
      if (modified && !event.shiftKey) {
        if (key === "f") action = searchAction;
        if (key === "b") action = sidebarAction;
        if (/^[1-7]$/.test(key)) action = pageAction(tabOrder[Number(key) - 1]);
      }
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
        if (key === "f5") action = refreshAction;
        if (key === "f1") action = helpAction;
      }
      if (!action) return;
      event.preventDefault();
      if (locked || action.disabled || (event.repeat && action !== searchAction)) return;
      if ([...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some((node) => node.getClientRects().length > 0)) return;
      dismissMenu();
      void action.run();
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  });

  return (
    <div className={`app${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
      <aside className="sidebar" inert={locked} onContextMenu={sidebarMenu} title="Right-click to choose which tabs are shown">
        <div className="brand">
          <img src="/manager-icon.png" alt="" className="app-icon" />
          <span className="brand-name">Simple VS Manager</span>
        </div>
        <nav id="app-navigation" className="sidebar-nav" aria-label="Main navigation">
          <div className="nav-group nav-main">
            {shownPrimary.map((t) => <NavButton key={t} current={tab} value={t} onSelect={setTab} />)}
            {shownSecondary.length > 0 && <div className="nav-divider" role="separator" />}
            {shownSecondary.map((t) => <NavButton key={t} current={tab} value={t} onSelect={setTab} />)}
          </div>
          <div className="nav-group nav-bottom">
            <NavButton current={tab} value="settings" onSelect={setTab} />
            <button type="button" className="nav-button" title="Help" aria-label="Help" onClick={() => setHelp(true)}>
              <Icon name="help" /><span>Help</span>
            </button>
          </div>
        </nav>
      </aside>
      <div className="app-content" inert={locked}>
        <header className="app-header">
          <button
            type="button"
            className="icon-button sidebar-toggle"
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-controls="app-navigation"
            aria-expanded={!sidebarCollapsed}
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          >
            <Icon name="sidebar" />
          </button>
          <MenuBar menus={[
            { label: "File", groups: [[launchAction, { label: "Manage profiles…", disabled: !env.data, run: () => setProfilesOpen(true) }, pageAction("settings")]] },
            { label: "Mods", groups: [[pageAction("mods"), pageAction("browse")], [searchAction, refreshAction]] },
            { label: "Modlists", groups: [[pageAction("modlists"), {
              label: "Open modlist builder", disabled: !dataReady, run: () => { setTab("browse"); builder.setOpen(true); },
            }, {
              label: "Open modlists folder", disabled: !dataReady, run: () => openFolder.mutate("modlists"),
            }]] },
            { label: "View", groups: [[sidebarAction], rowSize ? (Object.keys(ROW_SIZES) as RowSize[]).map((size) => ({
              label: ROW_SIZES[size].label + " rows",
              checked: rowSize[0] === size,
              run: () => rowSize[1](size),
            })) : [], tabVisibilityActions()] },
            { label: "Tools", groups: [[pageAction("configs"), pageAction("worlds"), pageAction("servers")]] },
            { label: "Help", groups: [[helpAction, { label: "What’s new", run: () => setReleaseNotes(true) }]] },
          ]} />
          <div className="header-spacer" />
          {update && !installUpdate.isPending && (
            <button type="button" className="badge-button update-badge" title={`Simple VS Manager ${update.version} is available`} onClick={() => setUpdateDialog(true)}>
              <Icon name="download" size={13} />Update {update.version}
            </button>
          )}
          {env.data?.settings.offlineMode && (
            <button type="button" className="offline-indicator" aria-label="Offline mode" title="Offline mode" onClick={() => setTab("settings")}>
              <Icon name="offline" size={13} /><span>Offline</span>
            </button>
          )}
          {(env.data?.gameVersion || appInfo.data) && (
            <div className="header-versions">
              {env.data?.gameVersion && <span className="game-version">Vintage Story {env.data.gameVersion}</span>}
              {appInfo.data && <span className="manager-version">Simple VS Manager {appInfo.data.version}</span>}
            </div>
          )}
          {env.data && (
            <button type="button" className="profile-button" title="Switch or manage game profiles" aria-haspopup="dialog" onClick={() => setProfilesOpen(true)}>
              <span className="profile-dot" aria-hidden="true" />
              <span>{env.data.settings.activeProfile}</span>
            </button>
          )}
          <button
            type="button"
            className="primary launch-button"
            aria-label={launch.isPending ? "Launching…" : "Launch Vintage Story"}
            disabled={!canLaunch || launch.isPending}
            title={shortcut ? `Launch through ${shortcut}` : canLaunch ? undefined : "Set the game and data folders first"}
            onClick={() => launch.mutate()}
          >
            <Icon name="play" />
            <span>{launch.isPending ? "Launching…" : "Launch Vintage Story"}</span>
          </button>
        </header>
        <ConfirmMods enabled={dataReady} onOpenMod={() => setTab("mods")} />
        <main className="app-main" ref={main} aria-label={pages[tab].title}>
          {env.isPending && <p className="empty-state">Looking for Vintage Story…</p>}
          {env.isError && <p className="empty-state error-text">Detection failed: {env.error.message}</p>}
          {env.data && !dataReady && tab !== "settings" && (
            <div className="setup-empty">
              <h2>Data folder not found</h2>
              <p className="muted">Set your Vintage Story data folder in Settings.</p>
              <button type="button" className="primary" onClick={() => setTab("settings")}><Icon name="settings" />Open Settings</button>
            </div>
          )}
          {env.data && dataReady && (
            <>
              <Page tab="mods" current={tab} visited={visited}>
                <InstalledModsPage os={env.data.os} enabled={dataReady} onEditConfig={editConfig} onBrowse={browse} />
              </Page>
              <Page tab="modlists" current={tab} visited={visited}>
                <ModlistsPage
                  os={env.data.os}
                  offline={env.data.settings.offlineMode}
                  droppedFile={droppedFile}
                  onDroppedFileHandled={clearDropped}
                />
              </Page>
              <Page tab="worlds" current={tab} visited={visited}>
                <WorldsPage os={env.data.os} enabled={dataReady} />
              </Page>
              <Page tab="servers" current={tab} visited={visited}>
                <ServersPage enabled={dataReady} gameVersion={env.data.gameVersion} shortcut={!!shortcut} />
              </Page>
              <Page tab="browse" current={tab} visited={visited}>
                <ModBrowserPage enabled={dataReady} />
              </Page>
              <Page tab="configs" current={tab} visited={visited}>
                <ConfigEditorPage enabled={dataReady} focusMod={configMod} />
              </Page>
            </>
          )}
          {env.data && (
            <Page tab="settings" current={tab} visited={visited}>
              <SetupOverviewPage env={env.data} />
            </Page>
          )}
        </main>
      </div>
      {profilesOpen && env.data && <ProfilesDialog env={env.data} onClose={() => setProfilesOpen(false)} />}
      {help && <HelpDialog onClose={() => setHelp(false)} onWhatsNew={() => {
        setHelp(false);
        setReleaseNotes(true);
      }} />}
      {update && updateDialog && !locked && (
        <ManagerUpdateDialog update={update} current={appInfo.data?.version} onInstall={startUpdate} onClose={() => setUpdateDialog(false)} />
      )}
      {releaseNotes && <CurrentReleaseNotesDialog version={appInfo.data?.version} onClose={() => setReleaseNotes(false)} />}
      {launchProgress.progress && <LaunchDialog progress={launchProgress.progress} backupPercent={launchProgress.backupPercent} />}
      {env.data && <InstallLinkDialogs enabled={dataReady} />}
      <Toaster />
    </div>
  );
}

/** A page that has been opened at least once; hidden pages keep their state but run no effects. */
function Page({ tab, current, visited, children }: { tab: Tab; current: Tab; visited: ReadonlySet<Tab>; children: ReactNode }) {
  if (!visited.has(tab)) return null;
  return <Activity mode={tab === current ? "visible" : "hidden"}>{children}</Activity>;
}

function NavButton({ current, value, onSelect }: { current: Tab; value: Tab; onSelect: (t: Tab) => void }) {
  const { title, icon } = pages[value];
  return (
    <button
      type="button"
      aria-current={current === value ? "page" : undefined}
      className="nav-button"
      aria-label={title}
      title={title}
      onClick={() => onSelect(value)}
    >
      <Icon name={icon} />
      <span>{title}</span>
    </button>
  );
}
