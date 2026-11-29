import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ModlistSummary, WorldSummary } from "../../bindings";
import { commands } from "../../bindings";
import { Worlds } from "./Worlds";
import { Toaster } from "../../components/Toast";
import { ContextMenuProvider } from "../../components/ContextMenu";

vi.mock("../../bindings", () => ({
  commands: { listWorlds: vi.fn(), listModlists: vi.fn(), launchWorld: vi.fn(), linkWorldModlist: vi.fn() },
  events: { modsChanged: { listen: async () => () => {} }, modlistProgress: { listen: async () => () => {} }, updateProgress: { listen: async () => () => {} } },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn(), save: vi.fn() }));

const list = (active: boolean): ModlistSummary => ({
  id: "Modlists/Main.json", fileName: "Main.json", kind: "modlist", name: "Main pack", description: null, icon: null,
  iconColor: null, version: null, gameVersion: null, uploader: null, modifiedMs: null, mods: [], configCount: 0,
  hasVersions: true, error: null, group: null, active, downloadsNeeded: 0, subscription: null, published: null,
});

const home: WorldSummary = {
  id: "Home-abcd1234", name: "Home", fileName: "Home.vcdbs", path: "/data/Saves/Home.vcdbs", sizeBytes: 2048,
  modifiedMs: Date.now(), linkedModlist: "Modlists/Main.json", backupsBytes: 2048, hasBeforeRestore: false,
  backups: [{ file: "2026-11-29 09.00.00.vcdbs", createdMs: Date.now(), sizeBytes: 2048, sourceModifiedMs: 1 }],
  launches: [{
    atMs: Date.now(), source: "worlds", gameVersion: "1.21.0", linkedModlist: "Modlists/Main.json", backup: null,
    mods: [{ modId: "carryon", name: "Carry On", version: "1.1.0" }],
    matched: { modlistId: "Modlists/Main.json", name: "Main pack", status: "olderVersions", differences: [{ modId: "carryon", name: "Carry On", used: "1.1.0", listed: "1.2.0", older: true }] },
  }],
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <ContextMenuProvider>
        <Worlds os="windows" enabled />
        <Toaster />
      </ContextMenuProvider>
    </QueryClientProvider>,
  );
}

describe("Worlds", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect() {}
    });
    vi.mocked(commands.listWorlds).mockResolvedValue({ status: "ok", data: [home] });
    vi.mocked(commands.launchWorld).mockResolvedValue({ status: "ok", data: true });
  });

  it("shows the linked modlist, older versions and plays straight away when the mods match", async () => {
    vi.mocked(commands.listModlists).mockResolvedValue({ status: "ok", data: [list(true)] });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Home/ }));
    expect(await screen.findByText("older versions of 1 mod")).toBeInTheDocument();
    expect(screen.getAllByText("Main pack").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await vi.waitFor(() => expect(commands.launchWorld).toHaveBeenCalledWith("Home-abcd1234"));
  });

  it("offers to switch mods first when the linked modlist isn't active", async () => {
    vi.mocked(commands.listModlists).mockResolvedValue({ status: "ok", data: [list(false)] });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Home/ }));
    expect(await screen.findByRole("button", { name: /Switch mods and play/ })).toBeInTheDocument();
  });
});
