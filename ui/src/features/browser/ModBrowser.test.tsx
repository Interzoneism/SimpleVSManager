import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BrowsePage } from "../../bindings";
import { commands } from "../../bindings";
import { ContextMenuProvider } from "../../components/ContextMenu";
import { forgetAll } from "../../lib/pageMemory";
import { resetBuilderForTests } from "./builderStore";
import { ModBrowser, gameVersionsLabel } from "./ModBrowser";

vi.hoisted(() => {
  class MemoryStorage {
    private items = new Map<string, string>();
    get length() { return this.items.size; }
    key(i: number) { return [...this.items.keys()][i] ?? null; }
    getItem(k: string) { return this.items.get(k) ?? null; }
    setItem(k: string, v: string) { this.items.set(k, String(v)); }
    removeItem(k: string) { this.items.delete(k); }
    clear() { this.items.clear(); }
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  for (const name of ["localStorage", "sessionStorage"]) {
    Object.defineProperty(globalThis, name, { value: new MemoryStorage(), configurable: true, writable: true });
  }
});

vi.mock("../../bindings", () => ({
  commands: {
    getEnvironment: vi.fn(),
    browseMods: vi.fn(),
    browseFacets: vi.fn(),
    browseThumbnails: vi.fn(),
    browseCardReports: vi.fn(),
  },
  events: { modsChanged: { listen: async () => () => {} } },
}));

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const page: BrowsePage = { total: 0, fetchedMs: Date.now(), suggestBasis: null, items: [] };
const mocked = commands as unknown as Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  forgetAll();
  resetBuilderForTests();
  mocked.getEnvironment.mockReturnValue(ok({ settings: { offlineMode: false } }));
  mocked.browseMods.mockReturnValue(ok(page));
  mocked.browseFacets.mockReturnValue(ok({ tags: [], gameVersions: ["1.23.0-pre.1", "1.22.0", "1.21.6", "1.21.5"] }));
  mocked.browseThumbnails.mockReturnValue(ok({}));
  mocked.browseCardReports.mockReturnValue(ok({}));
});

function renderBrowser() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ContextMenuProvider>
        <ModBrowser enabled />
      </ContextMenuProvider>
    </QueryClientProvider>,
  );
}

const lastCall = () => mocked.browseMods.mock.calls.at(-1)!;

test("labels the picked game versions", () => {
  expect(gameVersionsLabel([])).toBe("Any game version");
  expect(gameVersionsLabel(["1.21.6"])).toBe("For 1.21.6");
  expect(gameVersionsLabel(["1.21.6", "1.21.5"])).toBe("For 1.21.6, 1.21.5");
  expect(gameVersionsLabel(["1.22.0", "1.21.6", "1.21.5"])).toBe("For 3 game versions");
});

test("several game versions can be picked, kept newest first", async () => {
  renderBrowser();
  await waitFor(() => expect(mocked.browseMods).toHaveBeenCalled());
  expect(lastCall()[1]).toEqual([]);

  // Once the version list has loaded.
  await waitFor(() => {
    fireEvent.click(screen.getByRole("button", { name: /Game versions: Any game version/ }));
    expect(screen.getByRole("menuitemcheckbox", { name: /1\.21\.5/ })).toBeInTheDocument();
  });
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /1\.21\.5/ }));
  // The menu stays open for more picks.
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /1\.23\.0-pre\.1/ }));
  await waitFor(() => expect(lastCall()[1]).toEqual(["1.23.0-pre.1", "1.21.5"]));
  expect(screen.getByRole("button", { name: "Game versions: For 1.23.0-pre.1, 1.21.5" })).toBeInTheDocument();

  // "Any game version" clears them.
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Any game version/ }));
  await waitFor(() => expect(lastCall()[1]).toEqual([]));
});

test("the sort order can be flipped, but not for best match", async () => {
  renderBrowser();
  await waitFor(() => expect(mocked.browseMods).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: /Sort order/ })).toBeNull();

  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "downloads" } });
  fireEvent.click(screen.getByRole("button", { name: "Sort order: Highest first" }));
  await waitFor(() => expect(lastCall()[0]).toMatchObject({ sort: "downloads", reverse: true }));
  expect(screen.getByRole("button", { name: "Sort order: Lowest first" })).toBeInTheDocument();

  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "name" } });
  expect(screen.getByRole("button", { name: "Sort order: Z to A" })).toBeInTheDocument();

  // Best match always goes best first, whatever the toggle was.
  fireEvent.change(screen.getByRole("combobox", { name: "Sort by" }), { target: { value: "relevance" } });
  await waitFor(() => expect(lastCall()[0]).toMatchObject({ sort: "relevance", reverse: false }));
});
