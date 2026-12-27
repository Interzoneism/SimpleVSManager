import { useLayoutEffect } from "react";

// Controls with data-action reuse the same handler, disabled state and confirmations.
// Menu-only actions register callbacks while their page is visible.
export const pageActions = {
  mods: {
    shelfMenu: "Manage shelves, colours and order…", moveShelf: "Move selected mods to a shelf…",
    small: "Use small mod rows", medium: "Use medium mod rows", large: "Use large mod rows",
    reports: "View or submit a compatibility report…",
    enabled: "Show enabled mods", disabled: "Show disabled mods", problems: "Show mod problems", updates: "Show available updates",
    findMods: "Search installed mods", checkMods: "Check for mod updates", updateMods: "Review all mod updates",
    clearFilters: "Clear mod filters", saveList: "Save enabled mods as a modlist", pickList: "Load a saved modlist",
    enableMany: "Enable selected mods", disableMany: "Disable selected mods", updateSelected: "Update selected mods",
    deleteMods: "Delete selected mods…", exclude: "Exclude selected mods from updates", include: "Include selected mods in updates",
    includeUpdates: "Toggle updates for this mod", skip: "Skip this mod version", unskip: "Stop skipping this mod version",
    installVersion: "Install chosen mod version", fixDeps: "Fix missing dependencies", reveal: "Show selected mod in folder",
    website: "Open selected mod’s website", modPage: "Open selected mod on the Mod DB", editConfig: "Edit selected mod’s config",
    paths: "Copy selected mod paths", shelf: "Create a shelf from selection", unshelf: "Take selected mods off their shelf",
    collapseShelves: "Expand or collapse all shelves",
  },
  browse: {
    install: "Install a mod or choose a version…", favourite: "Add or remove a favourite mod…",
    buildMod: "Add or remove a mod in the builder…", copyId: "Copy a mod ID…", openMod: "Open a mod’s web page…",
    findOnline: "Search for mods to install", refreshBrowse: "Refresh the Mod DB", favourites: "Toggle favourites only",
    hideInstalled: "Toggle hiding installed mods", category: "Choose mod category", side: "Filter by client or server",
    versions: "Filter by game version", sortMods: "Choose mod sort order", reverse: "Reverse mod sort order",
    moreMods: "Show more mods", builder: "Toggle modlist builder", saveBuilder: "Save modlist draft", discardBuilder: "Discard modlist draft…",
  },
  configs: {
    findConfig: "Find a config file", linkConfig: "Link config to a mod", fields: "Edit config as fields",
    text: "Edit config as text", findSetting: "Find a setting", saveConfig: "Save selected config",
    revertConfig: "Revert unsaved changes", undoConfig: "Undo last config save…",
  },
  modlists: {
    listView: "Show modlists as a table", cardView: "Show modlists as cards",
    findList: "Search modlists", importList: "Import a modlist file", group: "Create a modlist group", editGroup: "Edit selected group",
    loadList: "Load selected modlist…", switchList: "Switch to selected modlist", updateList: "Update list with enabled mods…",
    listIcon: "Change modlist icon", exportList: "Export selected modlist…", pdf: "Export modlist as PDF", json: "Export modlist as JSON",
    serverCommands: "Copy server install commands", deleteList: "Delete selected modlists…", publish: "Publish modlist or changes",
    editPublished: "Edit published details", unpublish: "Unpublish modlist…", syncList: "Download followed modlist update",
    unfollow: "Stop following modlist", refreshCommunity: "Refresh community modlists", loadOnline: "Load online modlist…",
    showCopy: "Show my saved copy", follow: "Follow online modlist", saveCopy: "Save a local copy", vote: "Toggle upvote",
    hideList: "Hide selected modlist", hideAuthor: "Hide lists by selected author", unhide: "Show hidden lists and authors",
    moveIdentity: "Move online identity…",
  },
  worlds: {
    findWorld: "Search worlds", playWorld: "Play selected world", linkWorld: "Link or change world modlist",
    unlinkWorld: "Unlink world modlist", history: "View world launch history", worldCopies: "Restore or delete a world backup…",
  },
  servers: {
    mine: "Show saved servers", public: "Show public servers", findServer: "Search servers", addServer: "Add server",
    refreshServers: "Refresh public servers", join: "Join selected server", joinPassword: "Join with a password…",
    starServer: "Toggle favourite server", address: "Copy server address", editServer: "Edit saved server", removeServer: "Remove saved server…",
  },
  settings: {
    flatpak: "Use Flatpak for this profile", detect: "Search for game and data folders", "change-game": "Choose game folder", "change-data": "Choose data folder",
    "change-manager": "Move manager folder…", "reset-game": "Auto-detect game", "reset-data": "Auto-detect data folder",
    "reset-manager": "Move manager folder back to default…", pickShortcut: "Choose launch shortcut", clearShortcut: "Clear launch shortcut",
    closeOnLaunch: "Toggle closing manager on launch", offline: "Toggle offline mode", tracking: "Toggle play session tracking",
    links: "Toggle one-click mod installs", target: "Choose target game version", exact: "Toggle exact version matching",
    autoClear: "Toggle game cache cleanup on launch", limit: "Change download cache limit", clearManager: "Clear manager download cache…",
    backup: "Back up data now", backups: "Restore or delete a data backup…", autoBackup: "Toggle automatic backups",
    backupLocation: "Choose backup location", resetBackup: "Reset backup location", maxBackups: "Choose number of backups to keep",
    quickSwitch: "Toggle quick modlist switching", showCommands: "Toggle showing server commands", theme: "Change theme",
    verbose: "Toggle detailed logging",
  },
} as const;

export type Page = keyof typeof pageActions;
const handlers = new Map<string, () => void>();

export function useMenuActions<P extends Page>(page: P, actions: Partial<Record<keyof typeof pageActions[P], (() => void) | false>>) {
  useLayoutEffect(() => {
    const keys: string[] = [];
    for (const [id, run] of Object.entries(actions)) {
      if (typeof run !== "function") continue;
      const key = page + "/" + id;
      handlers.set(key, run as () => void);
      keys.push(key);
    }
    return () => keys.forEach((key) => handlers.delete(key));
  });
}

export function runPageAction(main: HTMLElement, page: Page, id: string) {
  if (!Object.prototype.hasOwnProperty.call(pageActions[page], id)) return false;
  const run = handlers.get(page + "/" + id);
  if (run) {
    run();
    return true;
  }
  const control = main.querySelector<HTMLElement>('[data-action="' + id + '"]');
  if (!control || control.matches(":disabled")) return false;
  control.scrollIntoView?.({ block: "nearest" });
  control.focus();
  if (control.matches("button, input[type=checkbox]")) control.click();
  return true;
}
