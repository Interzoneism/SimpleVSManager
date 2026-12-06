import { useRef } from "react";
import { useContextMenu, type MenuGroups } from "./ContextMenu";

export function MenuBar({ menus }: { menus: { label: string; groups: MenuGroups }[] }) {
  const openMenu = useContextMenu();
  const bar = useRef<HTMLDivElement>(null);

  function adjacent(index: number, step: number) {
    return bar.current?.querySelectorAll<HTMLButtonElement>("button")[(index + step + menus.length) % menus.length];
  }

  return (
    <div className="menu-bar" role="group" aria-label="Application menu" ref={bar}>
      {menus.map(({ label, groups }, index) => (
        <button key={label} type="button" aria-haspopup="menu" aria-expanded="false"
          onClick={(event) => {
            if (event.currentTarget.getAttribute("aria-expanded") === "true") event.currentTarget.focus();
            openMenu(event, label, groups, { below: true, onHorizontal: (step) => adjacent(index, step)?.click() });
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              adjacent(index, event.key === "ArrowLeft" ? -1 : 1)?.focus();
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (event.currentTarget.getAttribute("aria-expanded") !== "true") event.currentTarget.click();
            }
          }}>
          {label}
        </button>
      ))}
    </div>
  );
}
