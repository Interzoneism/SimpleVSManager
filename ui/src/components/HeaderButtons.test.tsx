import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { commands } from "../bindings";
import { HeaderButtons } from "./HeaderButtons";
import { ContextMenuProvider } from "./ContextMenu";
import { pageActions, runPageAction, type Page } from "./pageActions";

vi.mock("../bindings", () => ({ commands: { openKnownFolder: vi.fn() } }));

const pages = Object.fromEntries(Object.keys(pageActions).map((p) => [p, { title: p }])) as Record<Page, { title: string }>;
function setup() {
  const navigate = vi.fn();
  const view = render(<QueryClientProvider client={new QueryClient()}>
    <ContextMenuProvider>
      <HeaderButtons pages={pages} profiles={["Default"]} globals={[]} navigate={navigate} />
    </ContextMenuProvider>
  </QueryClientProvider>);
  return { ...view, navigate };
}

beforeEach(() => localStorage.clear());

test("a custom Mods folder button survives a restart and can be edited", async () => {
  vi.mocked(commands.openKnownFolder).mockResolvedValue({ status: "ok", data: null });
  const first = setup();
  fireEvent.click(screen.getByLabelText("Add custom button"));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Button text"), { target: { value: "My mods" } });
  expect(dialog.getByLabelText("Action")).toHaveValue("folder/mods");
  fireEvent.click(dialog.getByRole("button", { name: "Add button" }));
  first.unmount();
  const { navigate } = setup();
  fireEvent.click(screen.getByLabelText("My mods"));
  await waitFor(() => expect(commands.openKnownFolder).toHaveBeenCalledWith("mods"));
  fireEvent.contextMenu(screen.getByLabelText("My mods"));
  fireEvent.click(screen.getByText("Edit button…"));
  fireEvent.change(screen.getByLabelText("Find an action"), { target: { value: "add server" } });
  fireEvent.change(screen.getByLabelText("Action"), { target: { value: "servers/addServer" } });
  fireEvent.click(screen.getByText("Save changes"));
  fireEvent.click(screen.getByLabelText("My mods"));
  expect(navigate).toHaveBeenCalledWith("servers", "addServer");
});

test("actions respect availability and use the original control", () => {
  const click = vi.fn();
  const { container, rerender } = render(<button disabled data-action="deleteMods" onClick={click}>Delete</button>);
  expect(runPageAction(container, "mods", "deleteMods")).toBe(false);
  expect(runPageAction(container, "mods", "missing")).toBe(false);
  expect(click).not.toHaveBeenCalled();
  rerender(<button data-action="deleteMods" onClick={click}>Delete</button>);
  expect(runPageAction(container, "mods", "deleteMods")).toBe(true);
  expect(click).toHaveBeenCalledTimes(1);
});
