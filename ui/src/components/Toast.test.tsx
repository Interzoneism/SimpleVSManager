import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast, Toaster } from "./Toast";

afterEach(() => vi.useRealTimers());

it("shows toasts in the corner stack and closes them", () => {
  vi.useFakeTimers();
  render(<Toaster />);
  act(() => void toast.success("Saved the list."));
  act(() => void toast.error("Couldn't save."));
  const region = screen.getByRole("region", { name: "Notifications" });
  expect(region).toContainElement(screen.getByText("Saved the list."));
  expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save.");

  fireEvent.click(screen.getAllByRole("button", { name: "Close notification" })[0]);
  act(() => void vi.advanceTimersByTime(500));
  expect(screen.queryByText("Saved the list.")).not.toBeInTheDocument();
  expect(screen.getByText("Couldn't save.")).toBeInTheDocument();
});

it("times out on its own, but not while hovered, and not when sticky", () => {
  vi.useFakeTimers();
  render(<Toaster />);
  act(() => void toast.info("Short one"));
  act(() => void toast.warning("Sticky one", { duration: null }));
  const card = screen.getByText("Short one").closest(".toast")!;
  const timer = card.querySelector(".toast-timer") as HTMLElement;
  fireEvent.mouseEnter(card);
  expect(timer.style.animationPlayState).toBe("paused");
  act(() => void vi.advanceTimersByTime(20000));
  expect(screen.getByText("Short one")).toBeInTheDocument();
  fireEvent.mouseLeave(card);
  expect(timer.style.animationPlayState).toBe("running");
  expect(screen.getByText("Sticky one").closest(".toast")!.querySelector(".toast-timer")).toBeNull();

  // Times out on the clock alone, even when animations never run (reduced motion).
  act(() => void vi.advanceTimersByTime(6000));
  expect(screen.queryByText("Short one")).not.toBeInTheDocument();
  expect(screen.getByText("Sticky one")).toBeInTheDocument();
});

it("keeps toasts with their own action until closed, but ordinary errors time out", () => {
  vi.useFakeTimers();
  toast.setDefaultErrorAction({ label: "Open log", onClick: () => {} });
  try {
    render(<Toaster />);
    act(() => void toast.info("Update available", { action: { label: "Update", onClick: () => {} } }));
    act(() => void toast.error("Couldn't save."));
    act(() => void toast.success("Saved."));
    act(() => void vi.advanceTimersByTime(60000));
    expect(screen.getByText("Update available")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't save.")).not.toBeInTheDocument();
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  } finally {
    toast.setDefaultErrorAction(undefined);
    toast.clear();
  }
});

it("shows the same message once, runs its action and reports dismissal", () => {
  const onDismiss = vi.fn();
  const onClick = vi.fn();
  render(<Toaster />);
  act(() => void toast.error("Offline"));
  act(() => void toast.error("Offline"));
  expect(screen.getAllByText("Offline")).toHaveLength(1);

  act(() => void toast.info("Update ready", { id: "update", action: { label: "Open", onClick }, onDismiss }));
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(onClick).toHaveBeenCalledOnce();
  expect(onDismiss).toHaveBeenCalledOnce();
});

it("offers the default action on error toasts that have none", () => {
  const onClick = vi.fn();
  toast.setDefaultErrorAction({ label: "Open log", onClick });
  try {
    render(<Toaster />);
    act(() => void toast.error("Broke."));
    act(() => void toast.info("Fine."));
    fireEvent.click(screen.getByRole("button", { name: "Open log" }));
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button", { name: "Open log" })).toHaveLength(1);
  } finally {
    toast.setDefaultErrorAction(undefined);
    toast.clear();
  }
});
