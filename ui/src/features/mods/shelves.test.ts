import type { InstalledMod, ModShelf } from "../../bindings";
import { addShelf, buildShelfRows, deleteShelf, moveToShelf, nextShelfName, reorderShelf, rowKey, shelfActiveState } from "./shelves";

function mod(partial: Partial<InstalledMod> & { name: string }): InstalledMod {
  return {
    key: `/mods/${partial.name}.zip`,
    modId: partial.name.toLowerCase(),
    manifestName: null,
    version: "1.0.0",
    networkVersion: null,
    description: null,
    website: null,
    authors: [],
    contributors: [],
    dependencies: [],
    side: null,
    requiredOnClient: null,
    requiredOnServer: null,
    sourcePath: `/mods/${partial.name}.zip`,
    sourceKind: "zip",
    fileName: `${partial.name}.zip`,
    sizeBytes: null,
    modifiedMs: null,
    iconKey: null,
    error: null,
    loadError: null,
    missingDependencies: [],
    dependencyHasErrors: false,
    duplicates: [],
    isActive: true,
    ...partial,
  };
}

const shelf = (id: string, modIds: string[], collapsed = false): ModShelf => ({ id, name: id, collapsed, modIds, color: null });

const all = [mod({ name: "Fowl" }), mod({ name: "Fotsa", isActive: false }), mod({ name: "Patches" }), mod({ name: "Other" })];

describe("buildShelfRows", () => {
  it("is the plain list without shelves", () => {
    const { rows, order } = buildShelfRows(all, all, [], { filtering: false, expandAll: false, otherCollapsed: false });
    expect(rows.every((r) => r.kind === "mod")).toBe(true);
    expect(order).toEqual(all);
  });

  it("puts shelves first, then other mods, and skips collapsed mods", () => {
    const shelves = [shelf("animals", ["fowl", "fotsa"]), shelf("utils", ["patches"], true)];
    const { rows, order } = buildShelfRows(all, all, shelves, { filtering: false, expandAll: false, otherCollapsed: false });
    expect(rows.map(rowKey)).toEqual(["s:animals", `m:${all[0].key}`, `m:${all[1].key}`, "s:utils", "s:", `m:${all[3].key}`]);
    expect(order.map((m) => m.name)).toEqual(["Fowl", "Fotsa", "Other"]);
  });

  it("hides empty shelves while filtering and opens collapsed ones while searching", () => {
    const shelves = [shelf("animals", ["fowl"], true), shelf("utils", ["patches"])];
    const { rows } = buildShelfRows(all, [all[0]], shelves, { filtering: true, expandAll: true, otherCollapsed: false });
    expect(rows.map(rowKey)).toEqual(["s:animals", `m:${all[0].key}`]);
  });
});

describe("shelf edits", () => {
  it("moves mods so each is on one shelf", () => {
    let shelves = addShelf([], "a", "A", ["fowl", "fotsa"]);
    shelves = addShelf(shelves, "b", "B", ["Fotsa"]);
    expect(shelves.map((s) => s.modIds)).toEqual([["fowl"], ["fotsa"]]);
    shelves = moveToShelf(shelves, ["fowl"], null);
    expect(shelves[0].modIds).toEqual([]);
    expect(deleteShelf(shelves, "a").map((s) => s.id)).toEqual(["b"]);
  });

  it("reorders and names shelves", () => {
    const shelves = [shelf("a", []), shelf("b", []), shelf("c", [])];
    expect(reorderShelf(shelves, "c", "a").map((s) => s.id)).toEqual(["c", "a", "b"]);
    expect(reorderShelf(shelves, "a", null).map((s) => s.id)).toEqual(["b", "c", "a"]);
    expect(nextShelfName([{ ...shelf("x", []), name: "New shelf" }])).toBe("New shelf 2");
  });

  it("reports mixed enable state", () => {
    expect(shelfActiveState(all.slice(0, 2))).toMatchObject({ on: false, mixed: true });
    expect(shelfActiveState([all[0]])).toMatchObject({ on: true, mixed: false });
  });
});
