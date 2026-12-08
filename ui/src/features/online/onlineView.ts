import type { OnlineEntry } from "../../bindings";
import { compareVersions } from "../../lib/version";

export type OnlineSort = "newest" | "upvotes" | "subscribers" | "mods" | "name";

export interface OnlineFilters {
  /** A game version family such as "1.21" (matches 1.21, 1.21.5, 1.21.0-rc.2), or "" for any. */
  gameVersion?: string;
  /** Only lists with at least this many followers. */
  minFollowers?: number;
}

/** "1.21.5-rc.1" -> "1.21"; null when the list names no game version. */
export function gameVersionFamily(version: string | null | undefined): string | null {
  const m = /^\s*v?(\d+)\.(\d+)/.exec(version ?? "");
  return m ? `${m[1]}.${m[2]}` : null;
}

/** The game version families named by the listing, newest first. */
export function onlineGameVersions(all: OnlineEntry[]): string[] {
  const set = new Set<string>();
  for (const o of all) {
    const family = gameVersionFamily(o.entry.gameVersion);
    if (family) set.add(family);
  }
  return [...set].sort((a, b) => compareVersions(b, a));
}

/** Search (name, description, author, mod ids), filter and sort the online listing. */
export function filterOnline(all: OnlineEntry[], search: string, sort: OnlineSort, filters: OnlineFilters = {}): OnlineEntry[] {
  const q = search.trim().toLowerCase();
  const hit = (o: OnlineEntry) =>
    !q ||
    [o.entry.name, o.entry.description, o.entry.uploader].some((t) => (t ?? "").toLowerCase().includes(q)) ||
    o.entry.mods.some((m) => m.modId.toLowerCase().includes(q));
  const version = filters.gameVersion ?? "";
  const minFollowers = filters.minFollowers ?? 0;
  const out = all.filter((o) =>
    hit(o) &&
    (!version || gameVersionFamily(o.entry.gameVersion) === version) &&
    o.subscribers >= minFollowers,
  );
  const name = (o: OnlineEntry) => (o.entry.name ?? "").toLowerCase();
  out.sort((a, b) => {
    switch (sort) {
      case "subscribers":
        return b.subscribers - a.subscribers || name(a).localeCompare(name(b));
      case "upvotes":
        return b.upvotes - a.upvotes || b.subscribers - a.subscribers || name(a).localeCompare(name(b));
      case "mods":
        return b.entry.mods.length - a.entry.mods.length;
      case "name":
        return name(a).localeCompare(name(b));
      default:
        return (b.entry.updatedMs ?? 0) - (a.entry.updatedMs ?? 0);
    }
  });
  // Your own and followed lists first, whatever the sort.
  return [...out.filter((o) => o.mine), ...out.filter((o) => !o.mine && o.subscribed), ...out.filter((o) => !o.mine && !o.subscribed)];
}
