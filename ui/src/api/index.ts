// Query hooks around the generated bindings. Components use these, never `commands` directly,
// so caching and error handling stay in one place.
import { useCallback, useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type CardReports,
  commands,
  events,
  type AppError,
  type BrowseQuery,
  type DetectedEnvironment,
  type InstallLink,
  type ExportFormat,
  type LoadMode,
  type ModlistProgress,
  type ModlistSource,
  type ModlistSummary,
  type OnlineListing,
  type SaveGroupRequest,
  type SaveModlistRequest,
  type SaveBuiltModlistRequest,
  type KnownFolder,
  type LookupMode,
  type ModDbStatus,
  type ModList,
  type ModShelf,
  type PreferencesPatch,
  type BackupProgress,
  type GameInstallProgress,
  type MorePreferences,
  type ProfileChange,
  type ConfigLinkChange,
  type DetailsEdit,
  type ReportRequest,
  type Result,
  type UpdateProgress,
  type UpdateRequest,
  type WorldSummary,
  type JoinServer,
  type SavedServer,
  type ServerInput,
} from "../bindings";

/** Unwraps a tauri-specta Result, throwing the backend error so React Query can catch it. */
export async function unwrap<T>(promise: Promise<Result<T, AppError>>): Promise<T> {
  const result = await promise;
  if (result.status === "error") throw new Error(result.error.message);
  return result.data;
}

export const queryKeys = {
  appInfo: ["appInfo"] as const,
  environment: ["environment"] as const,
  mods: ["mods"] as const,
  moddb: ["moddb"] as const,
  moddbDetails: (modId: string) => ["moddbDetails", modId.toLowerCase()] as const,
  browse: ["browse"] as const,
  facets: ["browseFacets"] as const,
  cacheStats: ["modCacheStats"] as const,
  managerUpdate: ["managerUpdate"] as const,
  modlists: ["modlists"] as const,
  saveDefaults: ["modlistSaveDefaults"] as const,
  worlds: ["worlds"] as const,
  publicServers: ["publicServers"] as const,
  savedServers: ["savedServers"] as const,
  serverMods: ["downloadedServerMods"] as const,
};

export function useAppInfo() {
  return useQuery({ queryKey: queryKeys.appInfo, queryFn: () => commands.appInfo() });
}

// --- Environment and settings ------------------------------------------------------------------

export function useEnvironment() {
  return useQuery({
    queryKey: queryKeys.environment,
    queryFn: () => unwrap(commands.getEnvironment()),
  });
}

/** Mutation that returns a fresh environment; also refetches mods since folders may change. */
function useEnvironmentMutation<A>(fn: (arg: A) => Promise<Result<DetectedEnvironment, AppError>>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (arg: A) => unwrap(fn(arg)),
    onSuccess: (env) => {
      const previous = client.getQueryData<DetectedEnvironment>(queryKeys.environment);
      client.setQueryData(queryKeys.environment, env);
      if (previous?.dataDir?.path !== env.dataDir?.path || previous?.settings.activeProfile !== env.settings.activeProfile) {
        for (const key of ["mods", "moddb", "modConfigs", "modConfig", "worlds", "downloadedServerMods", "dataBackups", "modlists", "modlistSaveDefaults", "browse"]) {
          void client.resetQueries({ queryKey: [key] });
        }
      } else {
        void client.invalidateQueries({ queryKey: queryKeys.mods });
      }
    },
  });
}

export const useRefreshEnvironment = () => useEnvironmentMutation<void>(() => commands.refreshEnvironment());
export const useSelectFlatpak = () => useEnvironmentMutation<void>(() => commands.selectFlatpak());
export const useClearGameCache = () => useMutation({ mutationFn: () => unwrap(commands.clearGameCache()) });
export const useSetGameDirectory = () =>
  useEnvironmentMutation<string | null>((p) => commands.setGameDirectory(p));
export const useSetDataDirectory = () =>
  useEnvironmentMutation<string | null>((p) => commands.setDataDirectory(p));
export const useSetCloseAfterLaunch = () =>
  useEnvironmentMutation<boolean>((v) => commands.setCloseAfterLaunch(v));
export const useSetCustomShortcut = () =>
  useEnvironmentMutation<string | null>((p) => commands.setCustomShortcut(p));

/** Saves the Installed mods shelves; shown right away, rolled back if saving fails. */
export function useSetModShelves() {
  const client = useQueryClient();
  return useMutation({
    scope: { id: "mod-shelves" },
    mutationFn: (shelves: ModShelf[]) => unwrap(commands.setModShelves(shelves)),
    onMutate: async (shelves: ModShelf[]) => {
      await client.cancelQueries({ queryKey: queryKeys.environment });
      const previous = client.getQueryData<DetectedEnvironment>(queryKeys.environment);
      if (previous) client.setQueryData(queryKeys.environment, { ...previous, settings: { ...previous.settings, modShelves: shelves } });
      return { previous };
    },
    onError: (_e, _shelves, context) => {
      if (context?.previous) client.setQueryData(queryKeys.environment, context.previous);
    },
    onSuccess: (env) => {
      // A newer edit may already be queued; keep its optimistic shelves until it lands.
      if (client.isMutating({ predicate: (m) => m.options.scope?.id === "mod-shelves" }) > 1) return;
      client.setQueryData(queryKeys.environment, env);
    },
  });
}

/** Moves the manager folder (`null` = back to the default place). Restart afterwards. */
export function useMoveManagerFolder() {
  return useMutation({ mutationFn: (parent: string | null) => unwrap(commands.moveManagerFolder(parent)) });
}
export const restartApp = () => commands.restartApp();

export function useOpenKnownFolder() {
  return useMutation({
    mutationFn: (folder: KnownFolder) => unwrap(commands.openKnownFolder(folder)),
  });
}

// --- Installed mods ----------------------------------------------------------------------------

export function useMods(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.mods,
    queryFn: () => unwrap(commands.listMods()),
    enabled,
  });
}

function useModListMutation<A>(
  fn: (arg: A) => Promise<Result<ModList, AppError>>,
  optimistic?: (list: ModList, arg: A) => ModList,
) {
  const client = useQueryClient();
  return useMutation({
    // Changes to the mod list run one after another, so an older result never lands last.
    scope: { id: "mod-list" },
    mutationFn: (arg: A) => unwrap(fn(arg)),
    onMutate: async (arg: A) => {
      if (!optimistic) return undefined;
      await client.cancelQueries({ queryKey: queryKeys.mods });
      const previous = client.getQueryData<ModList>(queryKeys.mods);
      if (previous) client.setQueryData(queryKeys.mods, optimistic(previous, arg));
      return { previous };
    },
    onError: (_e, _arg, context) => {
      if (context?.previous) client.setQueryData(queryKeys.mods, context.previous);
    },
    onSuccess: (list) => {
      client.setQueryData(queryKeys.mods, list);
      void client.invalidateQueries({ queryKey: queryKeys.moddb });
      // Deleting saves an automatic backup.
      void client.invalidateQueries({ queryKey: queryKeys.modlists });
    },
  });
}

/** Shows the new on/off state right away; the backend's rescan then confirms it. */
export const useSetModsActive = () =>
  useModListMutation<{ keys: string[]; active: boolean }>(
    ({ keys, active }) => commands.setModsActive(keys, active),
    (list, { keys, active }) => {
      const set = new Set(keys);
      return { ...list, mods: list.mods.map((m) => (set.has(m.key) && !m.error ? { ...m, isActive: active } : m)) };
    },
  );
export const useDeleteMods = () => useModListMutation<string[]>((keys) => commands.deleteMods(keys));

export function useRevealMod() {
  return useMutation({ mutationFn: (key: string) => unwrap(commands.revealMod(key)) });
}

export function useOpenModWebsite() {
  return useMutation({ mutationFn: (key: string) => unwrap(commands.openModWebsite(key)) });
}

/** Refetches the mod list whenever the backend sees mod folders or clientsettings.json change. */
export function useModsChangedListener() {
  const client = useQueryClient();
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void events.modsChanged
      .listen(() => {
        void client.invalidateQueries({ queryKey: queryKeys.mods });
        void client.invalidateQueries({ queryKey: queryKeys.moddb });
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [client]);
}

// --- Game --------------------------------------------------------------------------------------

export function useLaunchGame() {
  const client = useQueryClient();
  // A missing custom shortcut is cleared by the backend, so refetch the settings on failure.
  return useMutation({
    mutationFn: () => unwrap(commands.launchGame()),
    onError: () => void client.invalidateQueries({ queryKey: queryKeys.environment }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: queryKeys.environment });
      void client.invalidateQueries({ queryKey: queryKeys.worlds });
    },
  });
}

// --- Mod DB: installed mods ---------------------------------------------------------------------

/**
 * Mod DB data for installed mods. The query itself only reads the disk cache (instant); the
 * network refresh runs through `useRefreshModDb` and writes into the same cache entry.
 * `modsStamp` ties it to the current mod list, since the backend summarises the last scan.
 */
export function useModDb(modsStamp: number) {
  return useQuery({
    queryKey: [...queryKeys.moddb, modsStamp],
    queryFn: () => unwrap(commands.moddbStatus("cacheOnly")),
    enabled: modsStamp > 0,
    // Keep showing the last summary while a new scan's one loads, so Latest, Tags and the
    // update buttons don't blink every time a mod is toggled.
    placeholderData: (prev) => prev,
  });
}

export function useRefreshModDb() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (mode: LookupMode) => unwrap(commands.moddbStatus(mode)),
    onMutate: (mode: LookupMode) => {
      // "Check for updates" also rescans the mod folders, for changes the watcher can't see
      // (network drives, edits inside folder mods on Linux).
      if (mode === "force") void client.invalidateQueries({ queryKey: queryKeys.mods });
    },
    onSuccess: (status: ModDbStatus) => {
      // Every cached status entry (any mods stamp) is now stale; seed the latest.
      client.setQueriesData({ queryKey: queryKeys.moddb }, status);
      void client.invalidateQueries({ queryKey: queryKeys.managerUpdate });
    },
  });
}

export function useModDbDetails(modId: string | null) {
  return useQuery({
    queryKey: queryKeys.moddbDetails(modId ?? ""),
    queryFn: () => unwrap(commands.moddbDetails(modId!, false)),
    enabled: !!modId,
    staleTime: 5 * 60_000,
  });
}

const EMPTY_PATCH: PreferencesPatch = {
  offlineMode: null,
  targetGameVersion: null,
  requireExactVersionMatch: null,
  modCacheLimitMb: null,
  clearGameCacheOnLaunch: null,
  skip: null,
  updateExcluded: null,
  favourite: null,
  modUsageTracking: null,
};

/** Changes update / Mod DB preferences. Pass only the fields to change. */
export function useUpdatePreferences() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<PreferencesPatch>) => unwrap(commands.updatePreferences({ ...EMPTY_PATCH, ...patch })),
    onSuccess: (env) => {
      client.setQueryData(queryKeys.environment, env);
      void client.invalidateQueries({ queryKey: queryKeys.moddb });
      void client.invalidateQueries({ queryKey: ["moddbDetails"] });
      void client.invalidateQueries({ queryKey: queryKeys.browse });
      void client.invalidateQueries({ queryKey: queryKeys.cacheStats });
    },
  });
}

export function useUpdateMods() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (requests: UpdateRequest[]) => unwrap(commands.updateMods(requests)),
    onSettled: (report) => {
      if (report) client.setQueryData(queryKeys.mods, report.list);
      void client.invalidateQueries({ queryKey: queryKeys.modlists });
      void client.invalidateQueries({ queryKey: queryKeys.moddb });
      void client.invalidateQueries({ queryKey: ["moddbDetails"] });
      void client.invalidateQueries({ queryKey: queryKeys.cacheStats });
      void client.invalidateQueries({ queryKey: queryKeys.browse });
    },
  });
}

export const cancelUpdates = () => commands.cancelUpdates();

export function useInstallMod() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ modId, version }: { modId: string; version: string | null }) =>
      unwrap(commands.installMod(modId, version)),
    onSuccess: (list) => {
      client.setQueryData(queryKeys.mods, list);
      void client.invalidateQueries({ queryKey: queryKeys.moddb });
      void client.invalidateQueries({ queryKey: queryKeys.browse });
      void client.invalidateQueries({ queryKey: queryKeys.cacheStats });
    },
  });
}

/** Installs, updates and enables whatever a mod's dependencies need. */
export function useFixDependencies() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => unwrap(commands.fixDependencies(key)),
    onSuccess: (report) => {
      client.setQueryData(queryKeys.mods, report.list);
      void client.invalidateQueries({ queryKey: queryKeys.moddb });
      void client.invalidateQueries({ queryKey: queryKeys.modlists });
      void client.invalidateQueries({ queryKey: queryKeys.cacheStats });
    },
  });
}

/** Subscribes to per-mod download/install progress. */
export function useUpdateProgress(onProgress: (p: UpdateProgress) => void) {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void events.updateProgress
      .listen((e) => onProgress(e.payload))
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [onProgress]);
}

// --- Mod DB: browser, cache, misc ---------------------------------------------------------------

export function useBrowseMods(query: BrowseQuery, gameVersions: string[], enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.browse, query, gameVersions],
    queryFn: () => unwrap(commands.browseMods(query, gameVersions, false)),
    enabled,
    placeholderData: (prev) => prev,
  });
}

const THUMB_CHUNK = 12;

/**
 * The Mod DB's own card pictures (`logofiledb`) for browser cards, by lower-case mod id. Looked
 * up in small batches so cards fill in as they arrive; a mod missing from the map keeps the
 * catalogue's logo, `null` means it has no picture.
 */
export function useBrowseThumbnails(modIds: string[], enabled = true): Record<string, string | null> {
  const chunks: string[][] = [];
  for (let i = 0; i < modIds.length; i += THUMB_CHUNK) chunks.push(modIds.slice(i, i + THUMB_CHUNK));
  return useQueries({
    queries: chunks.map((ids) => ({
      queryKey: ["browseThumbnails", ids] as const,
      queryFn: () => unwrap(commands.browseThumbnails(ids)),
      enabled,
      staleTime: Infinity,
      retry: false,
    })),
    combine: (results) => {
      const out: Record<string, string | null> = {};
      for (const r of results) {
        for (const [k, v] of Object.entries(r.data ?? {})) if (v !== undefined) out[k] = v;
      }
      return out;
    },
  });
}

/**
 * Player reports on the newest release of each browser card's mod, by lower-case mod id (same
 * batches as the thumbnails, and after them, since both need the mod's Mod DB page). `null` =
 * nobody reported on that release yet; a mod missing from the map isn't known yet.
 */
export function useBrowseCardReports(modIds: string[], afterThumbnails: boolean): Record<string, CardReports | null> {
  const client = useQueryClient();
  const chunks: string[][] = [];
  for (let i = 0; i < modIds.length; i += THUMB_CHUNK) chunks.push(modIds.slice(i, i + THUMB_CHUNK));
  return useQueries({
    queries: chunks.map((ids) => ({
      queryKey: ["browseCardReports", ids] as const,
      queryFn: async () => {
        if (afterThumbnails) {
          await client
            .ensureQueryData({ queryKey: ["browseThumbnails", ids], queryFn: () => unwrap(commands.browseThumbnails(ids)) })
            .catch(() => undefined);
        }
        return unwrap(commands.browseCardReports(ids));
      },
      staleTime: 30 * 60_000,
      retry: false,
    })),
    combine: (results) => {
      const out: Record<string, CardReports | null> = {};
      for (const r of results) {
        for (const [k, v] of Object.entries(r.data ?? {})) if (v !== undefined) out[k] = v;
      }
      return out;
    },
  });
}

export function useRefreshCatalogue() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(commands.browseMods(defaultBrowseQuery(), [], true)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.browse });
      void client.invalidateQueries({ queryKey: queryKeys.facets });
    },
  });
}

export function defaultBrowseQuery(): BrowseQuery {
  return {
    text: "",
    tags: [],
    side: null,
    sort: "relevance",
    reverse: false,
    onlyFavourites: false,
    hideInstalled: false,
    offset: 0,
    limit: 60,
    seedModIds: [],
  };
}

export function useBrowseFacets(enabled = true) {
  return useQuery({ queryKey: queryKeys.facets, queryFn: () => unwrap(commands.browseFacets()), enabled });
}

export function useModCacheStats() {
  return useQuery({ queryKey: queryKeys.cacheStats, queryFn: () => unwrap(commands.modCacheStats()) });
}

export function useClearModCache() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(commands.clearModCache()),
    onSuccess: (stats) => {
      client.setQueryData(queryKeys.cacheStats, stats);
      void client.invalidateQueries({ queryKey: ["moddbDetails"] });
    },
  });
}

export function useManagerUpdate() {
  return useQuery({ queryKey: queryKeys.managerUpdate, queryFn: () => unwrap(commands.managerUpdate()) });
}

/** The running version's release notes, fetched when `enabled`. */
export function useManagerReleaseNotes(enabled: boolean) {
  return useQuery({
    queryKey: ["managerReleaseNotes"],
    queryFn: () => unwrap(commands.managerReleaseNotes()),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

/** Downloads the new version, checks its signature and restarts into it. */
export function useInstallManagerUpdate() {
  return useMutation({ mutationFn: () => unwrap(commands.installManagerUpdate()) });
}

export function useOpenUrl() {
  return useMutation({ mutationFn: (url: string) => unwrap(commands.openUrl(url)) });
}

// --- Modlists, groups, backups -------------------------------------------------------

export function useModlists() {
  return useQuery({ queryKey: queryKeys.modlists, queryFn: () => unwrap(commands.listModlists()) });
}

/** Mutation whose result replaces (or is merged into) the modlist list. */
function useModlistMutation<A, R>(fn: (arg: A) => Promise<R>, toList?: (r: R, prev: ModlistSummary[]) => ModlistSummary[]) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      if (toList) client.setQueryData<ModlistSummary[]>(queryKeys.modlists, (prev) => toList(r, prev ?? []));
      void client.invalidateQueries({ queryKey: queryKeys.modlists });
    },
  });
}

const upsert = (s: ModlistSummary, prev: ModlistSummary[]) => [...prev.filter((p) => p.id !== s.id), s];

export function useModlistSaveDefaults(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.saveDefaults,
    queryFn: () => unwrap(commands.modlistSaveDefaults()),
    enabled,
    staleTime: 0,
  });
}

export const useSaveModlist = () =>
  useModlistMutation((r: SaveModlistRequest) => unwrap(commands.saveModlist(r)), (r, prev) => upsert(r.saved, prev));
export const useSaveModlistGroup = () =>
  useModlistMutation((r: SaveGroupRequest) => unwrap(commands.saveModlistGroup(r)), upsert);
export const useResolveGroupConflict = () =>
  useModlistMutation(
    (a: { id: string; modId: string; reference: string }) => unwrap(commands.resolveGroupConflict(a.id, a.modId, a.reference)),
    upsert,
  );
export const useSaveBuiltModlist = () =>
  useModlistMutation((r: SaveBuiltModlistRequest) => unwrap(commands.saveBuiltModlist(r)), upsert);
export const useUpdateModlistMods = () =>
  useModlistMutation((id: string) => unwrap(commands.updateModlistMods(id)), upsert);
export const useSetModlistIcon = () =>
  useModlistMutation(
    (a: { id: string; icon: string | null; color: string | null }) => unwrap(commands.setModlistIcon(a.id, a.icon, a.color)),
    upsert,
  );
export const useDeleteModlists = () =>
  useModlistMutation((ids: string[]) => unwrap(commands.deleteModlists(ids)), (r) => r);
export const useImportModlist = () =>
  useModlistMutation((a: { path: string; overwrite: boolean }) => unwrap(commands.importModlist(a.path, a.overwrite)), upsert);

export function useExportModlist() {
  return useMutation({
    mutationFn: (a: { id: string; path: string; format: ExportFormat }) => unwrap(commands.exportModlist(a.id, a.path, a.format)),
  });
}

export function useModlistPreview(source: ModlistSource | null, mode: LoadMode) {
  return useQuery({
    queryKey: ["modlistPreview", source, mode],
    queryFn: () => unwrap(commands.previewModlist(source!, mode)),
    enabled: !!source,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useModlistModCards(modIds: string[], enabled: boolean) {
  return useQuery({
    queryKey: ["modlistModCards", modIds],
    queryFn: () => unwrap(commands.modlistModCards(modIds, true)),
    enabled: enabled && modIds.length > 0,
    staleTime: 5 * 60_000,
  });
}

export function useApplyModlist() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (a: { source: ModlistSource; mode: LoadMode; importConfigs: boolean }) =>
      unwrap(commands.applyModlist(a.source, a.mode, a.importConfigs)),
    onSettled: (report) => {
      if (report?.list) client.setQueryData(queryKeys.mods, report.list);
      void client.invalidateQueries({ queryKey: queryKeys.mods });
      void client.invalidateQueries({ queryKey: queryKeys.moddb });
      void client.invalidateQueries({ queryKey: queryKeys.modlists });
      void client.invalidateQueries({ queryKey: queryKeys.cacheStats });
      void client.invalidateQueries({ queryKey: queryKeys.browse });
    },
  });
}

export function useModlistProgress(onProgress: (p: ModlistProgress) => void) {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void events.modlistProgress
      .listen((e) => onProgress(e.payload))
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [onProgress]);
}

// --- Cloud: online modlists, publishing, reports ----------------------------------------------

export function useCloudStatus(enabled = true) {
  return useQuery({ queryKey: ["cloudStatus"], queryFn: () => unwrap(commands.cloudStatus()), enabled, staleTime: 60_000 });
}

export function useOnlineModlists(enabled: boolean) {
  return useQuery({ queryKey: ["onlineModlists"], queryFn: () => unwrap(commands.onlineModlists()), enabled, staleTime: 5 * 60_000 });
}

function useCloudMutation<A, R>(fn: (a: A) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["onlineModlists"] });
      void client.invalidateQueries({ queryKey: queryKeys.modlists });
      void client.invalidateQueries({ queryKey: ["cloudSlots"] });
    },
  });
}

export const useHideOnline = () =>
  useCloudMutation((r: { registryId?: string; author?: string; clear?: boolean }) =>
    unwrap(commands.hideOnline({ registryId: r.registryId ?? null, author: r.author ?? null, clear: !!r.clear })),
  );
export const useSaveOnlineCopy = () =>
  useCloudMutation((a: { registryId: string; follow: boolean }) => unwrap(commands.saveOnlineCopy(a.registryId, a.follow)));
/** Upvotes a community modlist or takes it back; the card updates at once and rolls back on error. */
export function useSetUpvote() {
  const client = useQueryClient();
  const patch = (registryId: string, upvoted: boolean) =>
    client.setQueryData<OnlineListing>(["onlineModlists"], (old) => old && {
      ...old,
      entries: old.entries.map((o) => o.entry.registryId !== registryId || o.upvoted === upvoted
        ? o
        : { ...o, upvoted, upvotes: Math.max(0, o.upvotes + (upvoted ? 1 : -1)) }),
    });
  return useMutation({
    mutationFn: (a: { registryId: string; upvote: boolean }) => unwrap(commands.setModlistUpvote(a.registryId, a.upvote)),
    onMutate: (a) => patch(a.registryId, a.upvote),
    onError: (_e, a) => patch(a.registryId, !a.upvote),
  });
}
export const useSyncSubscription = () => useCloudMutation((id: string) => unwrap(commands.syncSubscription(id)));
export const useUnsubscribe = () => useCloudMutation((id: string) => unwrap(commands.unsubscribe(id)));
export const usePublishSaved = () => useCloudMutation((id: string) => unwrap(commands.publishSavedModlist(id)));
export const useUnpublish = () => useCloudMutation((id: string) => unwrap(commands.unpublishModlist(id)));
export const useEditPublished = () =>
  useCloudMutation((r: { registryId: string; edit: DetailsEdit }) => unwrap(commands.editPublishedModlist(r)));
export const useAcknowledgeNotices = () =>
  useCloudMutation((ids: string[]) => unwrap(commands.acknowledgeSubscriberNotices(ids)));

/** Your cloud slots. Reading them also saves published modlists that have no saved modlist
 * yet (from 2.x or another computer), so the modlists are refreshed when that happened. */
export function useCloudSlots(enabled: boolean) {
  const client = useQueryClient();
  return useQuery({
    queryKey: ["cloudSlots"],
    queryFn: async () => {
      const slots = await unwrap(commands.myCloudSlots());
      if (slots.localChanges) void client.invalidateQueries({ queryKey: queryKeys.modlists });
      return slots;
    },
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export function useModReports(modId: string | null, version: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["modReports", modId?.toLowerCase(), version],
    queryFn: () => unwrap(commands.modReports(modId!, version!)),
    enabled: enabled && !!modId && !!version,
    staleTime: 10 * 60_000,
  });
}

export function useSubmitModReport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (r: ReportRequest) => unwrap(commands.submitModReport(r)),
    onSuccess: (summary, r) => client.setQueryData(["modReports", r.modId.toLowerCase(), r.version], summary),
  });
}

export function usePlaySessions(enabled: boolean) {
  const query = useQuery({ queryKey: ["playSessions"], queryFn: () => unwrap(commands.checkPlaySessions()), enabled, staleTime: 0 });
  const { refetch } = query;
  // Check again when the window comes back (the player may have just finished a session).
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [enabled, refetch]);
  return query;
}

export function useAnswerPlaySessions() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (a: { keys: string[]; stop: boolean }) => unwrap(commands.answerPlaySessions(a.keys, a.stop)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["playSessions"] });
      void client.invalidateQueries({ queryKey: queryKeys.environment });
    },
  });
}

export function useMoveCloudIdentity() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => unwrap(commands.moveCloudIdentity()),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["cloudStatus"] });
      void client.invalidateQueries({ queryKey: ["onlineModlists"] });
      void client.invalidateQueries({ queryKey: ["cloudSlots"] });
    },
  });
}

// --- Data folder backups, configs, profiles, appearance ---------------------------------------

export function useDataBackups(enabled = true) {
  return useQuery({ queryKey: ["dataBackups"], queryFn: () => unwrap(commands.listDataBackups()), enabled });
}

function useBackupMutation<A, R>(fn: (a: A) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["dataBackups"] });
      void client.invalidateQueries({ queryKey: queryKeys.mods });
    },
  });
}

export const useCreateDataBackup = () => useBackupMutation((_: void) => unwrap(commands.createDataBackup()));
export const useRestoreDataBackup = () =>
  useBackupMutation((a: { id: string; safety: boolean }) => unwrap(commands.restoreDataBackup(a.id, a.safety)));
export const useDeleteDataBackup = () => useBackupMutation((id: string) => unwrap(commands.deleteDataBackup(id)));

export function useBackupProgress(onProgress: (p: BackupProgress) => void) {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void events.backupProgress
      .listen((e) => onProgress(e.payload))
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [onProgress]);
}

/**
 * Config files in ModConfig, matched to installed mods. Read again each time the Configs page is
 * shown (mods write new files when the game runs) and whenever the mod list reloads (matching
 * depends on which mods are installed).
 */
export function useModConfigs(enabled = true) {
  // Follows the mod list without loading it: its update time is part of the key.
  const mods = useQuery({ queryKey: queryKeys.mods, queryFn: () => unwrap(commands.listMods()), enabled: false });
  return useQuery({
    queryKey: ["modConfigs", mods.dataUpdatedAt],
    queryFn: () => unwrap(commands.listModConfigs()),
    enabled,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

/** Links a config file to a mod by hand, to no mod, or back to the automatic match. */
export function useLinkModConfig() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (a: { relativePath: string; change: ConfigLinkChange }) => unwrap(commands.linkModConfig(a.relativePath, a.change)),
    onSuccess: (list) => {
      client.setQueriesData({ queryKey: ["modConfigs"] }, list);
      // Saving a modlist offers config files by their mod.
      void client.invalidateQueries({ queryKey: queryKeys.saveDefaults });
    },
  });
}

export function useModConfig(relativePath: string | null) {
  return useQuery({
    queryKey: ["modConfig", relativePath],
    queryFn: () => unwrap(commands.readModConfig(relativePath!)),
    enabled: !!relativePath,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useSaveModConfig() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (a: { relativePath: string; text: string }) => unwrap(commands.saveModConfig(a.relativePath, a.text)),
    onSuccess: (file, a) => client.setQueryData(["modConfig", a.relativePath], file),
  });
}

/** Game version of each profile's game folder; refetched whenever the profiles change. */
export function useProfileGameVersions(env: DetectedEnvironment) {
  const s = env.settings;
  return useQuery({
    queryKey: ["profileGameVersions", s.activeProfile, env.gameVersion, s.profiles.map((p) => `${p.name}|${p.gameDirectory ?? ""}`).join("\n")],
    queryFn: () => unwrap(commands.profileGameVersions()),
  });
}

/** Game versions that can be downloaded for a new profile (empty on Windows). */
export function useInstallableGameVersions(enabled: boolean) {
  return useQuery({ queryKey: ["installableGameVersions"], queryFn: () => unwrap(commands.installableGameVersions()), enabled, staleTime: 10 * 60_000 });
}

export function useInstallGameVersion() {
  return useMutation({ mutationFn: (version: string) => unwrap(commands.installGameVersion(version)) });
}

export function useGameInstallProgress(onProgress: (p: GameInstallProgress) => void) {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void events.gameInstallProgress
      .listen((e) => onProgress(e.payload))
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [onProgress]);
}

export const useChangeProfile = () => useEnvironmentMutation<ProfileChange>((c) => commands.changeProfile(c));
export const useMorePreferences = () =>
  useEnvironmentMutation<Partial<MorePreferences>>((p) =>
    commands.updateMorePreferences({ theme: null, verboseLogging: null, autoDataBackups: null, maxDataBackups: null, dataBackupLocation: null, ...p }),
  );

// --- Worlds (save games) ------------------------------------------------------------------------

export function useWorlds(enabled = true) {
  return useQuery({ queryKey: queryKeys.worlds, queryFn: () => unwrap(commands.listWorlds()), enabled });
}

/** Mutation whose result replaces the world list. */
function useWorldMutation<A>(fn: (a: A) => Promise<WorldSummary[]>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (worlds) => client.setQueryData(queryKeys.worlds, worlds),
  });
}

export const useLinkWorldModlist = () =>
  useWorldMutation((a: { id: string; modlist: string | null }) => unwrap(commands.linkWorldModlist(a.id, a.modlist)));
export const useRestoreWorldBackup = () =>
  useWorldMutation((a: { id: string; file: string }) => unwrap(commands.restoreWorldBackup(a.id, a.file)));
export const useDeleteWorldBackup = () =>
  useWorldMutation((a: { id: string; file: string }) => unwrap(commands.deleteWorldBackup(a.id, a.file)));

/** Backs up the world, records the launch and starts the game in it. */
export function useLaunchWorld() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => unwrap(commands.launchWorld(id)),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: queryKeys.worlds });
      void client.invalidateQueries({ queryKey: queryKeys.environment });
    },
  });
}

// --- Multiplayer servers ------------------------------------------------------------------------

/** The game's public server list. Kept for a minute; Refresh fetches it again. */
export function usePublicServers(enabled = true) {
  return useQuery({
    queryKey: queryKeys.publicServers,
    queryFn: () => unwrap(commands.publicServers()),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export function useSavedServers(enabled = true) {
  return useQuery({ queryKey: queryKeys.savedServers, queryFn: () => commands.savedServers(), enabled });
}

/** Mods the game downloaded for servers, to mark the ones a server's players already have. */
export function useDownloadedServerMods(enabled = true) {
  return useQuery({ queryKey: queryKeys.serverMods, queryFn: () => unwrap(commands.downloadedServerMods()), enabled });
}

/** Mutation whose result replaces the saved servers. */
function useSavedServersMutation<A>(fn: (a: A) => Promise<SavedServer[]>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (servers) => client.setQueryData(queryKeys.savedServers, servers),
  });
}

export const useSaveServer = () => useSavedServersMutation((s: ServerInput) => unwrap(commands.saveServer(s)));
export const useDeleteServer = () => useSavedServersMutation((id: string) => unwrap(commands.deleteServer(id)));
export const useSetServerFavorite = () =>
  useSavedServersMutation((a: { id: string; favorite: boolean }) => unwrap(commands.setServerFavorite(a.id, a.favorite)));
export const useFavoritePublicServer = () =>
  useSavedServersMutation((a: { name: string; address: string }) => unwrap(commands.favoritePublicServer(a.name, a.address)));

/** Starts the game and joins the server; it shows under recent servers afterwards. */
export function useJoinServer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (s: JoinServer) => unwrap(commands.joinServer(s)),
    onError: () => void client.invalidateQueries({ queryKey: queryKeys.environment }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: queryKeys.savedServers });
      void client.invalidateQueries({ queryKey: queryKeys.serverMods });
    },
  });
}

// --- 1-click install links (vintagestorymodinstall://) ------------------------------------------

/** Install links from the Mod DB that arrived and haven't been answered yet, oldest first. */
export function useInstallLinks() {
  const [links, setLinks] = useState<InstallLink[]>([]);
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    const take = () =>
      void commands.takeInstallLinks().then((more) => {
        // Kept even after unmount: the backend already handed these over.
        if (more.length) setLinks((l) => [...l, ...more]);
      });
    void events.installLinkReceived
      .listen(take)
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      });
    // A link that started the app arrived before this listener.
    take();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
  const next = useCallback(() => setLinks((l) => l.slice(1)), []);
  return { link: links[0] ?? null, next };
}

export function useInstallLinksConfigurable() {
  return useQuery({ queryKey: ["installLinksConfigurable"], queryFn: () => commands.installLinksConfigurable(), staleTime: Infinity });
}

export const useSetInstallLinkHandler = () => useEnvironmentMutation<boolean>((on) => commands.setInstallLinkHandler(on));
