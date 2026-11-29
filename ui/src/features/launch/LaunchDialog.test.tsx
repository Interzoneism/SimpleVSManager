import { fireEvent, render, screen } from "@testing-library/react";
import type { LaunchProgress } from "../../bindings";
import { commands } from "../../bindings";
import { LaunchDialog } from "./LaunchDialog";

vi.mock("../../bindings", () => ({ commands: { cancelLaunch: vi.fn() }, events: {} }));

const progress = (over: Partial<LaunchProgress>): LaunchProgress => ({
  stage: "running", stepKind: "worldBackup", step: 2, total: 3, label: "Backing up Home", world: "Home", server: null, percent: 40, canCancel: true, ...over,
});

describe("LaunchDialog", () => {
  it("shows the step and cancels", () => {
    render(<LaunchDialog progress={progress({})} backupPercent={null} />);
    expect(screen.getByRole("dialog", { name: 'Starting "Home"' })).toBeInTheDocument();
    expect(screen.getByText(/Backing up Home/)).toBeInTheDocument();
    expect(screen.getByText("Step 2 of 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Cancel/ }));
    expect(commands.cancelLaunch).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Cancelling/ })).toBeDisabled();
  });

  it("names the server being joined", () => {
    render(<LaunchDialog progress={progress({ world: null, server: "Cozy Village", stepKind: "checkingMods", step: 1 })} backupPercent={null} />);
    expect(screen.getByRole("dialog", { name: 'Joining "Cozy Village"' })).toBeInTheDocument();
  });

  it("can't cancel once the game is starting", () => {
    render(<LaunchDialog progress={progress({ stepKind: "starting", step: 3, label: "Starting Vintage Story", canCancel: false, percent: null })} backupPercent={null} />);
    expect(screen.getByRole("button", { name: /Cancel/ })).toBeDisabled();
  });

  it("says when the game started", () => {
    render(<LaunchDialog progress={progress({ stage: "started", world: null, canCancel: false })} backupPercent={null} />);
    expect(screen.getByText("Vintage Story is starting.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
