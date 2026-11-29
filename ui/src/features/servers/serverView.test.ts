import { describe, expect, it } from "vitest";
import type { DownloadedServerMod, InstalledMod, PublicServer } from "../../bindings";
import { defaultFilter, filterServers, modsSummary, playersLabel, playstyleLabel, publicEntry, sameAddress, serverModRows, versionMatches } from "./serverView";

const server = (p: Partial<PublicServer>): PublicServer => ({
  name: "Server",
  address: "203.0.113.5:42420",
  description: "",
  playstyle: "surviveandbuild",
  gameVersion: "1.21.5",
  players: 0,
  maxPlayers: 16,
  hasPassword: false,
  whitelisted: false,
  mods: [],
  ...p,
});

const installed = (modId: string, version: string): InstalledMod => ({ modId, version, name: `${modId} mod` }) as InstalledMod;

describe("servers", () => {
  it("compares addresses with and without the default port", () => {
    expect(sameAddress("Play.Example.com:42420", "play.example.com")).toBe(true);
    expect(sameAddress("play.example.com:42421", "play.example.com")).toBe(false);
    expect(publicEntry("203.0.113.5", [server({})])?.name).toBe("Server");
  });

  it("labels play styles, players and versions", () => {
    expect(playstyleLabel("surviveandbuild")).toBe("Survive and build");
    expect(playstyleLabel("custompvp")).toBe("Custompvp");
    expect(playersLabel({ players: 3, maxPlayers: 16 })).toBe("3 / 16 players");
    expect(playersLabel({ players: 1, maxPlayers: 0 })).toBe("1 player");
    expect(versionMatches("1.21.5", "v1.21.5")).toBe(true);
    expect(versionMatches("1.21.4", "1.21.5")).toBe(false);
    expect(versionMatches("", "1.21.5")).toBe(true);
  });

  it("filters, searches and sorts the public list", () => {
    const list = [
      server({ name: "Busy", players: 9, mods: [{ modId: "carryon", version: "1.0" }] }),
      server({ name: "Old", gameVersion: "1.20.0", players: 20 }),
      server({ name: "Locked", hasPassword: true, players: 2 }),
      server({ name: "Empty", whitelisted: true }),
    ];
    const names = (f: Partial<ReturnType<typeof defaultFilter>>) => filterServers(list, { ...defaultFilter("1.21.5"), ...f }).map((s) => s.name);
    expect(names({})).toEqual(["Busy", "Locked", "Empty"]);
    expect(names({ gameVersion: null })).toEqual(["Old", "Busy", "Locked", "Empty"]);
    expect(names({ hidePassword: true, hideWhitelisted: true })).toEqual(["Busy"]);
    expect(names({ hideEmpty: true, vanillaOnly: true })).toEqual(["Locked"]);
    expect(names({ search: "carry" })).toEqual(["Busy"]);
    expect(names({ sort: "name" })).toEqual(["Busy", "Empty", "Locked"]);
    expect(names({ sort: "mostMods" })[0]).toBe("Busy");
  });

  it("marks which of a server's mods you already have", () => {
    const downloaded: DownloadedServerMod[] = [{ modId: "xskills", version: "0.8.0", folder: "203.0.113.5" }];
    const rows = serverModRows(
      [
        { modId: "carryon", version: "1.8.0" },
        { modId: "XSkills", version: "0.8.0" },
        { modId: "primitive", version: "2.0" },
        { modId: "newmod", version: "1.0" },
      ],
      [installed("carryon", "1.8.0"), installed("primitive", "1.9")],
      downloaded,
    );
    expect(rows.map((r) => [r.modId, r.state])).toEqual([
      ["newmod", "missing"],
      ["primitive", "otherVersion"],
      ["XSkills", "downloaded"],
      ["carryon", "installed"],
    ]);
    expect(rows.find((r) => r.modId === "carryon")?.name).toBe("carryon mod");
    expect(modsSummary(rows)).toBe("2 of 4 mods to download");
    expect(modsSummary(rows.slice(2))).toBe("You have all 2 mods");
    expect(modsSummary([])).toBe("No mods");
  });
});
