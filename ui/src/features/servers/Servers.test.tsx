import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { PublicServer, SavedServer } from "../../bindings";
import { commands } from "../../bindings";
import { Servers } from "./Servers";
import { Toaster } from "../../components/Toast";

vi.mock("../../bindings", () => ({
  commands: {
    savedServers: vi.fn(),
    publicServers: vi.fn(),
    listMods: vi.fn(),
    downloadedServerMods: vi.fn(),
    joinServer: vi.fn(),
    saveServer: vi.fn(),
    favoritePublicServer: vi.fn(),
  },
  events: { modsChanged: { listen: async () => () => {} } },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn(), save: vi.fn() }));

const cozy: PublicServer = {
  name: "Cozy Village", address: "203.0.113.5:42420", description: "Friendly survival", playstyle: "surviveandbuild",
  gameVersion: "1.21.5", players: 3, maxPlayers: 16, hasPassword: false, whitelisted: false,
  mods: [{ modId: "carryon", version: "1.8.0" }, { modId: "xskills", version: "0.8.0" }],
};
const locked: PublicServer = { ...cozy, name: "Locked Keep", address: "198.51.100.7:42420", hasPassword: true, players: 1, mods: [] };
const friends: SavedServer = {
  id: "1", name: "Friends", address: "friends.example.com", password: "pw", favorite: true, notes: null, addedMs: 1, lastJoinedMs: null,
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  return render(
    <QueryClientProvider client={client}>
      <Servers enabled gameVersion="1.21.5" shortcut={false} />
      <Toaster />
    </QueryClientProvider>,
  );
}

describe("Servers", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect() {}
    });
    vi.mocked(commands.savedServers).mockResolvedValue([friends]);
    vi.mocked(commands.publicServers).mockResolvedValue({ status: "ok", data: { servers: [cozy, locked], fetchedMs: Date.now() } });
    vi.mocked(commands.listMods).mockResolvedValue({
      status: "ok",
      data: { mods: [{ modId: "carryon", version: "1.8.0", name: "Carry On" }], searchPaths: [], dataDir: "/data" } as never,
    });
    vi.mocked(commands.downloadedServerMods).mockResolvedValue({ status: "ok", data: [] });
    vi.mocked(commands.joinServer).mockResolvedValue({ status: "ok", data: true });
  });

  it("joins a saved private server with its saved password", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Friends/ }));
    expect(screen.getByText(/Not on it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    await vi.waitFor(() =>
      expect(commands.joinServer).toHaveBeenCalledWith({ name: "Friends", address: "friends.example.com", password: "pw", rememberPassword: false }),
    );
  });

  it("lists public servers with their mods and asks for a password when needed", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Public servers/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Cozy Village/ }));
    expect(await screen.findByText("1 of 2 mods to download")).toBeInTheDocument();
    expect(screen.getByText("In your mods")).toBeInTheDocument();
    expect(screen.getByText("Downloads on join")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Locked Keep/ }));
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    const field = await screen.findByLabelText("Password");
    fireEvent.change(field, { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Remember/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Join" }).at(-1)!);
    await vi.waitFor(() =>
      expect(commands.joinServer).toHaveBeenCalledWith({ name: "Locked Keep", address: "198.51.100.7:42420", password: "secret", rememberPassword: true }),
    );
  });

  it("filters the public list", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /Public servers/ }));
    await screen.findByRole("button", { name: /Cozy Village/ });
    fireEvent.click(screen.getByRole("checkbox", { name: /Hide password/ }));
    expect(screen.queryByRole("button", { name: /Locked Keep/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search servers" }), { target: { value: "xskills" } });
    expect(screen.getByRole("button", { name: /Cozy Village/ })).toBeInTheDocument();
  });
});
