import type { DownloadedServerMod, InstalledMod, PublicServer, SavedServer, ServerMod } from "../../bindings";

export const DEFAULT_PORT = 42420;

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The same server, whether or not the default port is written out (as the backend compares). */
export function sameAddress(a: string, b: string): boolean {
  const canonical = (s: string) => {
    const lower = s.trim().toLowerCase();
    const suffix = `:${DEFAULT_PORT}`;
    if (lower.endsWith(suffix)) {
      const host = lower.slice(0, -suffix.length);
      if (host && !host.endsWith(":")) return host;
    }
    return lower;
  };
  return canonical(a) === canonical(b);
}

const PLAYSTYLES: Record<string, string> = {
  surviveandbuild: "Survive and build",
  exploration: "Exploration",
  wildernesssurvival: "Wilderness survival",
  creativebuilding: "Creative building",
  homosapiens: "Homo sapiens",
};

/** A readable play style, such as "Survive and build". */
export function playstyleLabel(id: string): string {
  if (!id) return "";
  return PLAYSTYLES[id.toLowerCase()] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/** The server runs the game version you have. Unknown versions count as matching. */
export function versionMatches(serverVersion: string, mine: string | null | undefined): boolean {
  if (!serverVersion.trim() || !mine?.trim()) return true;
  return normalizeVersion(serverVersion) === normalizeVersion(mine);
}

function normalizeVersion(v: string) {
  return v.trim().toLowerCase().replace(/^v/, "");
}

export type ServerSort = "players" | "name" | "fewestMods" | "mostMods";

export type ServerFilter = {
  search: string;
  /** Only servers on this game version (`null` = any). */
  gameVersion: string | null;
  hideWhitelisted: boolean;
  hidePassword: boolean;
  hideEmpty: boolean;
  /** Only servers without mods. */
  vanillaOnly: boolean;
  sort: ServerSort;
};

export const defaultFilter = (gameVersion: string | null): ServerFilter => ({
  search: "",
  gameVersion,
  hideWhitelisted: false,
  hidePassword: false,
  hideEmpty: false,
  vanillaOnly: false,
  sort: "players",
});

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Search on name, address, description, play style and mod ids, then the filters and sort. */
export function filterServers(servers: PublicServer[], f: ServerFilter): PublicServer[] {
  const query = words(f.search);
  const shown = servers.filter((s) => {
    if (f.gameVersion && !versionMatches(s.gameVersion, f.gameVersion)) return false;
    if (f.hideWhitelisted && s.whitelisted) return false;
    if (f.hidePassword && s.hasPassword) return false;
    if (f.hideEmpty && s.players === 0) return false;
    if (f.vanillaOnly && s.mods.length > 0) return false;
    if (!query.length) return true;
    const text = [s.name, s.address, s.description, playstyleLabel(s.playstyle), ...s.mods.map((m) => m.modId)].join(" ").toLowerCase();
    return query.every((w) => text.includes(w));
  });
  const byName = (a: PublicServer, b: PublicServer) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  const sorters: Record<ServerSort, (a: PublicServer, b: PublicServer) => number> = {
    players: (a, b) => b.players - a.players || byName(a, b),
    name: byName,
    fewestMods: (a, b) => a.mods.length - b.mods.length || b.players - a.players,
    mostMods: (a, b) => b.mods.length - a.mods.length || b.players - a.players,
  };
  return [...shown].sort(sorters[f.sort]);
}

/** Saved servers matching the search (name, address, notes). */
export function filterSaved(servers: SavedServer[], search: string): SavedServer[] {
  const query = words(search);
  if (!query.length) return servers;
  return servers.filter((s) => {
    const text = [s.name, s.address, s.notes ?? ""].join(" ").toLowerCase();
    return query.every((w) => text.includes(w));
  });
}

/** The public list entry for a saved server, when it is on the list. */
export function publicEntry(address: string, servers: PublicServer[] | undefined): PublicServer | undefined {
  return servers?.find((p) => sameAddress(p.address, address));
}

/** The saved entry for a server, when it is saved. */
export function savedEntry(address: string, saved: SavedServer[] | undefined): SavedServer | undefined {
  return saved?.find((s) => sameAddress(s.address, address));
}

/** "3 / 16 players", or "3 players" when the maximum is unknown. */
export function playersLabel(s: Pick<PublicServer, "players" | "maxPlayers">): string {
  return s.maxPlayers > 0 ? `${s.players} / ${s.maxPlayers} players` : plural(s.players, "player");
}

export type ModState =
  /** In your own mods, same version. */
  | "installed"
  /** The game already downloaded this version for a server. */
  | "downloaded"
  /** You have it, but another version. */
  | "otherVersion"
  /** The game downloads it when you join. */
  | "missing";

export type ServerModRow = { modId: string; version: string; name: string; state: ModState };

function sameVersion(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  return normalizeVersion(a) === normalizeVersion(b);
}

/** Each of a server's mods with whether you already have it. Missing mods come first. */
export function serverModRows(mods: ServerMod[], installed: InstalledMod[] | undefined, downloaded: DownloadedServerMod[] | undefined): ServerModRow[] {
  const rank: Record<ModState, number> = { missing: 0, otherVersion: 1, downloaded: 2, installed: 3 };
  return mods
    .map((m) => {
      const id = m.modId.toLowerCase();
      const own = (installed ?? []).filter((i) => i.modId.toLowerCase() === id);
      const copies = (downloaded ?? []).filter((d) => d.modId.toLowerCase() === id);
      const state: ModState = own.some((i) => sameVersion(i.version, m.version))
        ? "installed"
        : copies.some((d) => sameVersion(d.version, m.version))
          ? "downloaded"
          : own.length || copies.length
            ? "otherVersion"
            : "missing";
      return { modId: m.modId, version: m.version, name: own[0]?.name ?? m.modId, state };
    })
    .sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** "12 of 40 mods already downloaded" style summary of the rows. */
export function modsSummary(rows: ServerModRow[]): string {
  if (!rows.length) return "No mods";
  const missing = rows.filter((r) => r.state === "missing" || r.state === "otherVersion").length;
  if (!missing) return `You have all ${plural(rows.length, "mod")}`;
  return `${missing} of ${plural(rows.length, "mod")} to download`;
}
