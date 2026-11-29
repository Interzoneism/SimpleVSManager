import type { ModlistMatch, ModlistSummary, WorldLaunch, WorldSummary } from "../../bindings";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** How a launch's mods relate to a modlist, e.g. "older versions of 2 mods". `null` = exact. */
export function matchDetail(m: ModlistMatch): string | null {
  const older = m.differences.filter((d) => d.older).length;
  const newer = m.differences.length - older;
  switch (m.status) {
    case "exact":
      return null;
    case "olderVersions":
      return `older versions of ${plural(older, "mod")}`;
    case "newerVersions":
      return `newer versions of ${plural(newer, "mod")}`;
    case "mixedVersions":
      return `${older} older and ${newer} newer mod version${m.differences.length === 1 ? "" : "s"}`;
  }
}

/** One line for a launch: "Main list", "Main list, with older versions of 2 mods" or "12 mods". */
export function launchSummary(l: WorldLaunch): string {
  if (l.matched) {
    const detail = matchDetail(l.matched);
    return detail ? `${l.matched.name}, with ${detail}` : l.matched.name;
  }
  return l.mods.length ? `${plural(l.mods.length, "mod")}, not a saved modlist` : "No mods";
}

/** The world's linked modlist, `"missing"` when it was deleted, or `null` when none is linked. */
export function linkedModlist(w: WorldSummary, lists: ModlistSummary[] | undefined): ModlistSummary | "missing" | null {
  if (!w.linkedModlist) return null;
  if (!lists) return null;
  return lists.find((l) => l.id === w.linkedModlist) ?? "missing";
}

/** Search on world name, linked modlist and the modlist used last. */
export function filterWorlds(worlds: WorldSummary[], query: string, lists: ModlistSummary[] | undefined) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return worlds;
  return worlds.filter((w) => {
    const linked = linkedModlist(w, lists);
    const text = [w.name, typeof linked === "object" && linked ? linked.name : "", w.launches[0]?.matched?.name ?? ""].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
