import { describe, expect, it } from "vitest";
import type { OnlineEntry } from "../../bindings";
import { filterOnline, gameVersionFamily, onlineGameVersions } from "./onlineView";

const entry = (id: string, over: Partial<OnlineEntry["entry"]> = {}, extra: Partial<OnlineEntry> = {}): OnlineEntry => ({
  entry: {
    registryId: id,
    name: id,
    description: null,
    icon: null,
    iconColor: null,
    version: null,
    uploader: "Bob",
    gameVersion: null,
    mods: [],
    revision: 1,
    createdMs: null,
    updatedMs: null,
    complete: false,
    ...over,
  },
  subscribers: 0,
  subscribed: false,
  upvotes: 0,
  upvoted: false,
  mine: false,
  localId: null,
  ...extra,
});

describe("filterOnline", () => {
  it("searches names, authors and mod ids, and keeps yours and followed first", () => {
    const all = [
      entry("b", { updatedMs: 3, mods: [{ modId: "carryon", version: null }] }),
      entry("a", { updatedMs: 2, uploader: "Alice" }),
      entry("c", { updatedMs: 1 }, { subscribed: true }),
      entry("d", { updatedMs: 0 }, { mine: true }),
    ];
    expect(filterOnline(all, "", "newest").map((e) => e.entry.registryId)).toEqual(["d", "c", "b", "a"]);
    expect(filterOnline(all, "CARRY", "newest").map((e) => e.entry.registryId)).toEqual(["b"]);
    expect(filterOnline(all, "alice", "name").map((e) => e.entry.registryId)).toEqual(["a"]);
  });

  it("sorts by followers", () => {
    const all = [entry("x", {}, { subscribers: 1 }), entry("y", {}, { subscribers: 5 })];
    expect(filterOnline(all, "", "subscribers").map((e) => e.entry.registryId)).toEqual(["y", "x"]);
  });

  it("sorts by upvotes, then followers", () => {
    const all = [entry("x", {}, { upvotes: 2 }), entry("y", {}, { upvotes: 7 }), entry("z", {}, { upvotes: 2, subscribers: 3 })];
    expect(filterOnline(all, "", "upvotes").map((e) => e.entry.registryId)).toEqual(["y", "z", "x"]);
  });

  it("filters by game version family and follower count", () => {
    const all = [
      entry("a", { gameVersion: "1.21.5" }, { subscribers: 12 }),
      entry("b", { gameVersion: "1.21.0-rc.2" }, { subscribers: 2 }),
      entry("c", { gameVersion: "1.20.11" }, { subscribers: 40 }),
      entry("d", {}, { subscribers: 100 }),
    ];
    const ids = (f: Parameters<typeof filterOnline>[3]) => filterOnline(all, "", "name", f).map((e) => e.entry.registryId);
    expect(ids({ gameVersion: "1.21" })).toEqual(["a", "b"]);
    expect(ids({ minFollowers: 10 })).toEqual(["a", "c", "d"]);
    expect(ids({ gameVersion: "1.21", minFollowers: 10 })).toEqual(["a"]);
    expect(onlineGameVersions(all)).toEqual(["1.21", "1.20"]);
    expect(gameVersionFamily("v1.22.0-pre.1")).toBe("1.22");
    expect(gameVersionFamily(null)).toBeNull();
  });
});
