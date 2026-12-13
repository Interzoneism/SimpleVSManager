import { describe, expect, it } from "vitest";
import { nextColumnSort, parseColumnSort, sortByColumn, type ModlistSortFields } from "./modlistListView";

const row = (name: string, extra: Partial<ModlistSortFields> = {}): ModlistSortFields => ({
  name, author: null, mods: 0, gameVersion: null, followers: null, upvotes: null, updatedMs: null, ...extra,
});
const names = (rows: ModlistSortFields[]) => rows.map((r) => r.name);

describe("modlist list view sorting", () => {
  it("keeps the section's order without a sort", () => {
    const rows = [row("b"), row("a")];
    expect(sortByColumn(rows, (r) => r, null, "asc")).toBe(rows);
  });

  it("sorts numbers and puts missing values last both ways", () => {
    const rows = [row("a", { upvotes: 2 }), row("b"), row("c", { upvotes: 9 })];
    expect(names(sortByColumn(rows, (r) => r, "upvotes", "desc"))).toEqual(["c", "a", "b"]);
    expect(names(sortByColumn(rows, (r) => r, "upvotes", "asc"))).toEqual(["a", "c", "b"]);
  });

  it("sorts game versions numerically", () => {
    const rows = [row("a", { gameVersion: "1.9.0" }), row("b", { gameVersion: "1.21.5" }), row("c", { gameVersion: "1.20" })];
    expect(names(sortByColumn(rows, (r) => r, "gameVersion", "desc"))).toEqual(["b", "c", "a"]);
  });

  it("breaks ties by name", () => {
    const rows = [row("Zed", { mods: 3 }), row("alpha", { mods: 3 })];
    expect(names(sortByColumn(rows, (r) => r, "mods", "desc"))).toEqual(["alpha", "Zed"]);
  });

  it("flips the same column and starts numbers newest/biggest first", () => {
    expect(nextColumnSort("", "name")).toBe("name:asc");
    expect(nextColumnSort("name:asc", "name")).toBe("name:desc");
    expect(nextColumnSort("name:asc", "updated")).toBe("updated:desc");
    expect(parseColumnSort("bogus:desc")).toEqual({ key: null, direction: "asc" });
  });
});
