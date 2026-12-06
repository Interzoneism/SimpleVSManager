import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { commands } from "../../bindings";
import { InstallLinkDialogs } from "./InstallLinkDialog";

vi.mock("../../bindings", () => ({
  commands: {
    takeInstallLinks: vi.fn(),
    moddbDetails: vi.fn(),
    listMods: vi.fn(),
    installMod: vi.fn(),
    updateMods: vi.fn(),
  },
  events: {
    installLinkReceived: { listen: vi.fn(() => Promise.resolve(() => {})) },
    updateProgress: { listen: vi.fn(() => Promise.resolve(() => {})) },
  },
}));

const mocked = vi.mocked(commands);
const release = (version: string, compatible = true) => ({ version, downloadUrl: "", fileName: null, gameVersions: ["1.21.5"], compatible, changelog: null });
const details = {
  info: { modId: "carryon", assetId: 1, name: "Carry On", author: "Someone", pageUrl: null, logoUrl: null, side: null, releases: [release("1.9.0"), release("1.8.0")], latestCompatibleIndex: 0 },
  descriptionHtml: null,
  cachedVersions: [],
  error: null,
};
const modList = (mods: object[]) => ({ status: "ok", data: { mods, searchPaths: [], dataDir: "", clientSettingsFound: true } });

function renderDialogs() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <InstallLinkDialogs enabled />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocked.moddbDetails.mockResolvedValue({ status: "ok", data: details } as never);
});

it("asks before installing the linked version", async () => {
  mocked.takeInstallLinks.mockResolvedValue([{ modId: "carryon", version: "1.8.0" }]);
  mocked.listMods.mockResolvedValue(modList([]) as never);
  mocked.installMod.mockResolvedValue(modList([]) as never);
  renderDialogs();
  expect(await screen.findByText(/Install Carry On 1\.8\.0 by Someone\?/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Install 1\.8\.0/ }));
  await waitFor(() => expect(mocked.installMod).toHaveBeenCalledWith("carryon", "1.8.0"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("offers to switch versions when the mod is installed", async () => {
  mocked.takeInstallLinks.mockResolvedValue([{ modId: "CarryOn", version: null }]);
  mocked.listMods.mockResolvedValue(modList([{ key: "/mods/carryon.zip", modId: "carryon", name: "Carry On", version: "1.8.0" }]) as never);
  renderDialogs();
  expect(await screen.findByText(/Replace it with 1\.9\.0\?/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /Switch to 1\.9\.0/ })).toBeTruthy();
});

it("says so when the version is already installed", async () => {
  mocked.takeInstallLinks.mockResolvedValue([{ modId: "carryon", version: "1.9.0" }]);
  mocked.listMods.mockResolvedValue(modList([{ key: "/mods/carryon.zip", modId: "carryon", name: "Carry On", version: "1.9.0" }]) as never);
  renderDialogs();
  expect(await screen.findByText(/already installed/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
