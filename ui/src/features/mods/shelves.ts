import type { InstalledMod, ModShelf } from "../../bindings";
import { canToggleMod } from "./modView";

/**
 * Shelves: user-made, collapsible sections of the Installed mods list. Mods are kept by
 * lower-case mod id (so a shelf survives updates); a mod sits on at most one shelf. Mods on no
 * shelf are listed under "Other mods" (the `null` shelf).
 */

/**
 * Colours a shelf can have: the same muted palette (and ids) as modlist icons, using each
 * theme's glyph colour. Stored by id; `null` is the default, uncoloured look.
 */
export const SHELF_COLORS = [
  { id: "sage", label: "Sage", value: "#a9c5a4" },
  { id: "moss", label: "Moss", value: "#c7cc90" },
  { id: "ochre", label: "Ochre", value: "#dcc490" },
  { id: "clay", label: "Clay", value: "#e1aa8e" },
  { id: "rose", label: "Rose", value: "#e5b0be" },
  { id: "plum", label: "Plum", value: "#c8abcc" },
  { id: "indigo", label: "Indigo", value: "#aeb5e3" },
  { id: "slate", label: "Slate", value: "#a4b6ca" },
  { id: "teal", label: "Teal", value: "#90c9c1" },
  { id: "parchment", label: "Parchment", value: "#ddd5c4" },
] as const;

/** The CSS colour of a shelf, or `null` when it has none (or an unknown one). */
export const shelfColor = (shelf: ModShelf | null) =>
  SHELF_COLORS.find((c) => c.id === shelf?.color)?.value ?? null;

/** The id a mod is stored under on a shelf. */
export const shelfModId = (mod: InstalledMod) => (mod.modId || mod.key).toLowerCase();

export type ShelfHeader = {
  kind: "shelf";
  /** `null` = "Other mods" (mods on no shelf). */
  shelf: ModShelf | null;
  /** Mods shown under it right now (after filters), in display order. */
  mods: InstalledMod[];
  /** All installed mods on it, ignoring filters. */
  installed: InstalledMod[];
  collapsed: boolean;
};
export type ShelfModRow = { kind: "mod"; mod: InstalledMod; shelfId: string | null };
export type ShelfRow = ShelfHeader | ShelfModRow;

export const rowKey = (row: ShelfRow) =>
  row.kind === "mod" ? `m:${row.mod.key}` : `s:${row.shelf?.id ?? ""}`;

/**
 * Lays out the table: each shelf header followed by its (expanded) mods, then "Other mods".
 * Without shelves the list is the plain mod list. `filtering` hides shelves with no matching
 * mods; `expandAll` shows collapsed shelves' matches (while searching).
 */
export function buildShelfRows(
  all: InstalledMod[],
  visible: InstalledMod[],
  shelves: ModShelf[],
  opts: { filtering: boolean; expandAll: boolean; otherCollapsed: boolean },
): { rows: ShelfRow[]; order: InstalledMod[] } {
  if (shelves.length === 0) {
    return { rows: visible.map((mod) => ({ kind: "mod", mod, shelfId: null })), order: visible };
  }
  const owner = new Map<string, string>();
  for (const shelf of shelves) for (const id of shelf.modIds) if (!owner.has(id)) owner.set(id, shelf.id);
  const shelfOf = (mod: InstalledMod) => owner.get(shelfModId(mod)) ?? null;

  const rows: ShelfRow[] = [];
  const order: InstalledMod[] = [];
  const section = (shelf: ModShelf | null, savedCollapsed: boolean) => {
    const id = shelf?.id ?? null;
    const mods = visible.filter((m) => shelfOf(m) === id);
    if (opts.filtering && mods.length === 0) return;
    const collapsed = savedCollapsed && !(opts.expandAll && mods.length > 0);
    rows.push({ kind: "shelf", shelf, mods, installed: all.filter((m) => shelfOf(m) === id), collapsed });
    if (collapsed) return;
    for (const mod of mods) {
      rows.push({ kind: "mod", mod, shelfId: id });
      order.push(mod);
    }
  };
  for (const shelf of shelves) section(shelf, shelf.collapsed);
  section(null, opts.otherCollapsed);
  return { rows, order };
}

/** On / off / mixed state of a shelf's enable switch, from the mods that can be toggled. */
export function shelfActiveState(mods: InstalledMod[]): { on: boolean; mixed: boolean; toggleable: InstalledMod[] } {
  const toggleable = mods.filter(canToggleMod);
  const active = toggleable.filter((m) => m.isActive).length;
  return { on: toggleable.length > 0 && active === toggleable.length, mixed: active > 0 && active < toggleable.length, toggleable };
}

export function newShelfId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Puts `modIds` on the shelf `target` (`null` = take them off every shelf). */
export function moveToShelf(shelves: ModShelf[], modIds: string[], target: string | null): ModShelf[] {
  const moving = new Set(modIds.map((id) => id.toLowerCase()));
  return shelves.map((shelf) => {
    const kept = shelf.modIds.filter((id) => !moving.has(id));
    return { ...shelf, modIds: shelf.id === target ? [...kept, ...moving] : kept };
  });
}

/** Adds a shelf at the end holding `modIds` (taken off their old shelves). */
export function addShelf(shelves: ModShelf[], id: string, name: string, modIds: string[]): ModShelf[] {
  return moveToShelf([...shelves, { id, name, collapsed: false, modIds: [], color: null }], modIds, id);
}

export function updateShelf(shelves: ModShelf[], id: string, change: Partial<ModShelf>): ModShelf[] {
  return shelves.map((shelf) => (shelf.id === id ? { ...shelf, ...change } : shelf));
}

/** Removes a shelf; its mods go back to "Other mods". */
export function deleteShelf(shelves: ModShelf[], id: string): ModShelf[] {
  return shelves.filter((shelf) => shelf.id !== id);
}

/** Moves shelf `id` in front of `before` (`null` = to the end). */
export function reorderShelf(shelves: ModShelf[], id: string, before: string | null): ModShelf[] {
  const moving = shelves.find((s) => s.id === id);
  if (!moving || id === before) return shelves;
  const rest = shelves.filter((s) => s.id !== id);
  const at = before == null ? rest.length : rest.findIndex((s) => s.id === before);
  rest.splice(at < 0 ? rest.length : at, 0, moving);
  return rest;
}

/** A free default name: "New shelf", "New shelf 2", ... */
export function nextShelfName(shelves: ModShelf[]): string {
  const taken = new Set(shelves.map((s) => s.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = n === 1 ? "New shelf" : `New shelf ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}
