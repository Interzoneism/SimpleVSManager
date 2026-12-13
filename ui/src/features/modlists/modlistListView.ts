// Sorting for the Modlists page's list view. No React.
import { compareVersions } from "../../lib/version";

export type ModlistColumnSort = "name" | "author" | "mods" | "gameVersion" | "followers" | "upvotes" | "updated";

export const MODLIST_COLUMN_SORTS: ModlistColumnSort[] = ["name", "author", "mods", "gameVersion", "followers", "upvotes", "updated"];

/** The values a list-view row is sorted by. */
export interface ModlistSortFields {
  name: string;
  author: string | null;
  /** `null` when the list can't be read. */
  mods: number | null;
  gameVersion: string | null;
  followers: number | null;
  upvotes: number | null;
  updatedMs: number | null;
}

/** Columns whose first click sorts biggest / newest first. */
const DESC_FIRST: ModlistColumnSort[] = ["mods", "gameVersion", "followers", "upvotes", "updated"];

/** A saved "key:direction" sort, or no sort (keep the section's own order). */
export function parseColumnSort(saved: string): { key: ModlistColumnSort | null; direction: "asc" | "desc" } {
  const [key, dir] = saved.split(":");
  return MODLIST_COLUMN_SORTS.includes(key as ModlistColumnSort)
    ? { key: key as ModlistColumnSort, direction: dir === "desc" ? "desc" : "asc" }
    : { key: null, direction: "asc" };
}

/** The sort after clicking a column header: the same column flips, a new one starts at its natural direction. */
export function nextColumnSort(saved: string, key: ModlistColumnSort): string {
  const current = parseColumnSort(saved);
  if (current.key === key) return `${key}:${current.direction === "asc" ? "desc" : "asc"}`;
  return `${key}:${DESC_FIRST.includes(key) ? "desc" : "asc"}`;
}

const text = (s: string | null) => (s ?? "").toLowerCase();

/** Sorts rows by a column. Rows without a value go last either way; ties keep name order. */
export function sortByColumn<T>(rows: T[], fields: (row: T) => ModlistSortFields, key: ModlistColumnSort | null, direction: "asc" | "desc"): T[] {
  if (!key) return rows;
  const sign = direction === "asc" ? 1 : -1;
  const value = (f: ModlistSortFields) => {
    switch (key) {
      case "name": return f.name;
      case "author": return f.author;
      case "mods": return f.mods;
      case "gameVersion": return f.gameVersion;
      case "followers": return f.followers;
      case "upvotes": return f.upvotes;
      case "updated": return f.updatedMs;
    }
  };
  const compare = (a: ModlistSortFields, b: ModlistSortFields): number => {
    const va = value(a);
    const vb = value(b);
    const missingA = va == null || va === "";
    const missingB = vb == null || vb === "";
    if (missingA || missingB) return Number(missingA) - Number(missingB);
    if (key === "gameVersion") return sign * compareVersions(va as string, vb as string);
    if (typeof va === "number" && typeof vb === "number") return sign * (va - vb);
    return sign * text(va as string).localeCompare(text(vb as string));
  };
  return rows
    .map((row) => ({ row, f: fields(row) }))
    .sort((a, b) => compare(a.f, b.f) || text(a.f.name).localeCompare(text(b.f.name)))
    .map((x) => x.row);
}
