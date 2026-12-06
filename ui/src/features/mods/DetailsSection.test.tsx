import { fireEvent, render, screen } from "@testing-library/react";
import { DetailsSection } from "./DetailsSection";

beforeEach(() => localStorage.clear());

test("a section collapsed by default opens from its title and remembers it", () => {
  const { unmount } = render(<DetailsSection id="t" title="Versions and info" defaultCollapsed>body</DetailsSection>);
  expect(screen.queryByText("body")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Versions and info" }));
  expect(screen.getByText("body")).toBeInTheDocument();
  unmount();
  render(<DetailsSection id="t" title="Versions and info" defaultCollapsed>body</DetailsSection>);
  expect(screen.getByText("body")).toBeInTheDocument();
});

test("an open section collapses from its title", () => {
  render(<DetailsSection id="r" title="Player reports">body</DetailsSection>);
  fireEvent.click(screen.getByRole("button", { name: "Player reports" }));
  expect(screen.queryByText("body")).not.toBeInTheDocument();
});
