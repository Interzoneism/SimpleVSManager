import { describe, expect, it } from "vitest";
import type { ModlistMatch, ModlistSummary, WorldLaunch, WorldSummary } from "../../bindings";
import { filterWorlds, launchSummary, linkedModlist, matchDetail } from "./worldView";

const match = (status: ModlistMatch["status"], older: boolean[]): ModlistMatch => ({
  modlistId: "Main.json",
  name: "Main",
  status,
  differences: older.map((o, i) => ({ modId: `m${i}`, name: `M${i}`, used: "1.0.0", listed: "1.1.0", older: o })),
});

const launch = (matched: ModlistMatch | null, mods = 3): WorldLaunch => ({
  atMs: 0,
  source: "worlds",
  gameVersion: "1.21.0",
  linkedModlist: null,
  backup: null,
  mods: Array.from({ length: mods }, (_, i) => ({ modId: `m${i}`, name: `M${i}`, version: "1.0.0" })),
  matched,
});

const world = (over: Partial<WorldSummary>): WorldSummary => ({
  id: "w", name: "Home", fileName: "Home.vcdbs", path: "/Saves/Home.vcdbs", sizeBytes: 1, modifiedMs: null,
  linkedModlist: null, launches: [], backups: [], backupsBytes: 0, hasBeforeRestore: false, ...over,
});

describe("worldView", () => {
  it("describes how a launch matches its modlist", () => {
    expect(matchDetail(match("exact", []))).toBeNull();
    expect(matchDetail(match("olderVersions", [true, true]))).toBe("older versions of 2 mods");
    expect(matchDetail(match("newerVersions", [false]))).toBe("newer versions of 1 mod");
    expect(matchDetail(match("mixedVersions", [true, false]))).toBe("1 older and 1 newer mod versions");
    expect(launchSummary(launch(match("olderVersions", [true])))).toBe("Main, with older versions of 1 mod");
    expect(launchSummary(launch(match("exact", [])))).toBe("Main");
    expect(launchSummary(launch(null, 12))).toBe("12 mods, not a saved modlist");
    expect(launchSummary(launch(null, 0))).toBe("No mods");
  });

  it("finds the linked modlist and searches", () => {
    const lists = [{ id: "Main.json", name: "Main pack" } as ModlistSummary];
    expect(linkedModlist(world({}), lists)).toBeNull();
    expect(linkedModlist(world({ linkedModlist: "Main.json" }), lists)).toBe(lists[0]);
    expect(linkedModlist(world({ linkedModlist: "Gone.json" }), lists)).toBe("missing");
    const ws = [world({ id: "a", name: "Home", linkedModlist: "Main.json" }), world({ id: "b", name: "Creative" })];
    expect(filterWorlds(ws, "pack", lists).map((w) => w.id)).toEqual(["a"]);
    expect(filterWorlds(ws, "crea", lists).map((w) => w.id)).toEqual(["b"]);
    expect(filterWorlds(ws, "", lists)).toHaveLength(2);
  });
});
