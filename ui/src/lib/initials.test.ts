import { describe, expect, it } from "vitest";
import { modInitials } from "./initials";

describe("modInitials", () => {
  it.each([
    ["Carry On", "CO"],
    ["CarryOn", "CO"],
    ["carryon", "C"],
    ["Expanded Foods", "EF"],
    ["[1.20] Primitive Survival", "PS"],
    ["Better Ruins (Fork)", "BR"],
    ["A Culinary Artillery", "AC"],
    ["xSkills", "XS"],
    ["Ölmühle", "Ö"],
    ["  ", "?"],
    ["!!!", "!"],
  ])("%s → %s", (name, expected) => expect(modInitials(name)).toBe(expected));
});
