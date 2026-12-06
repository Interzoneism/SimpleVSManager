import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "./Toast";

/**
 * `checked` makes a checkbox item; `keepOpen` leaves the menu open after it (for toggling several).
 * `swatch` makes a colour dot (a CSS colour, or `null` for "no colour"); a group of only swatches
 * is laid out as one row, with `label` as each dot's name.
 */
export type MenuAction = {
  label: string; run: () => void | Promise<void>; disabled?: boolean; danger?: boolean; checked?: boolean; keepOpen?: boolean;
  swatch?: string | null;
  shortcut?: string;
  keyShortcut?: string;
};
export type MenuGroups = (MenuAction | false | undefined)[][];
/** `below` opens the menu under the clicked control (a menu button) instead of at the pointer. */
type OpenMenu = (event: ReactMouseEvent<HTMLElement>, label: string, groups: MenuGroups, options?: { below?: boolean; onHorizontal?: (step: number) => void }) => void;
type Menu = {
  x: number;
  y: number;
  label: string;
  groups: MenuAction[][];
  onHorizontal?: (step: number) => void;
  trigger: HTMLElement | null;
};

const ContextMenu = createContext<OpenMenu>(() => {});
const DismissContextMenu = createContext(() => {});
export const useContextMenu = () => useContext(ContextMenu);
export const useDismissContextMenu = () => useContext(DismissContextMenu);
export const copyText = (text: string) => navigator.clipboard.writeText(text);

const textControl = 'textarea, input:not([type]), input:is([type="text"], [type="search"], [type="url"], [type="tel"], [type="password"])';
const focusable = "button, input, a[href], [tabindex]";

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const popup = useRef<HTMLDivElement>(null);

  const close = useCallback((restore: boolean) => {
    if (restore && menu?.trigger?.isConnected) menu.trigger.focus({ preventScroll: true });
    setMenu(null);
  }, [menu]);

  const open = useCallback<OpenMenu>((event, label, groups, options) => {
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.currentTarget.matches(focusable)
      ? event.currentTarget
      : event.currentTarget.querySelector<HTMLElement>("button:enabled") ?? event.currentTarget.querySelector<HTMLElement>(focusable);
    const rect = options?.below ? event.currentTarget.getBoundingClientRect() : null;
    setMenu((current) => options?.onHorizontal && current?.trigger === trigger ? null : {
      x: rect ? rect.left : event.clientX, y: rect ? rect.bottom + 2 : event.clientY, label, trigger,
      groups: groups.map((group) => group.filter((item): item is MenuAction => !!item)).filter((group) => group.length > 0),
      onHorizontal: options?.onHorizontal,
    });
  }, []);

  useEffect(() => {
    const openTextMenu = (event: MouseEvent) => {
      if (!(event.target instanceof HTMLElement) || popup.current?.contains(event.target)) return;
      const control = event.target.closest<HTMLInputElement | HTMLTextAreaElement>(textControl);
      if (control && !control.disabled) {
        const selected = control.selectionStart !== control.selectionEnd && control.type !== "password";
        const editable = !control.readOnly;
        setMenu({
          x: event.clientX, y: event.clientY, label: "Text editing", trigger: control,
          groups: [[
            { label: "Cut", disabled: !editable || !selected, run: () => { document.execCommand("cut"); } },
            { label: "Copy", disabled: !selected, run: () => { document.execCommand("copy"); } },
            {
              label: "Paste", disabled: !editable,
              run: async () => {
                const text = await navigator.clipboard.readText();
                if (document.activeElement === control) document.execCommand("insertText", false, text);
              },
            },
          ], [{ label: "Select all", disabled: !control.value, run: () => { control.select(); } }]],
        });
        return;
      }
      const selection = window.getSelection()?.toString();
      if (selection) {
        setMenu({
          x: event.clientX, y: event.clientY, label: "Selected text", trigger: null,
          groups: [[{ label: "Copy", run: () => copyText(selection) }]],
        });
      } else {
        setMenu(null);
      }
    };
    const keyboardMenu = (event: KeyboardEvent) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      const target = document.activeElement;
      if (!(target instanceof HTMLElement) || popup.current?.contains(target)) return;
      event.preventDefault();
      const rect = target.getBoundingClientRect();
      target.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true, cancelable: true, button: 2,
        clientX: Math.round(rect.left + 8), clientY: Math.round(rect.bottom),
      }));
    };
    document.addEventListener("contextmenu", openTextMenu);
    document.addEventListener("keydown", keyboardMenu, true);
    return () => {
      document.removeEventListener("contextmenu", openTextMenu);
      document.removeEventListener("keydown", keyboardMenu, true);
    };
  }, []);

  useLayoutEffect(() => {
    const node = popup.current;
    if (!menu || !node) return;
    const { offsetWidth: width, offsetHeight: height } = node;
    const edge = 8;
    const fit = (start: number, size: number, limit: number) =>
      Math.max(edge, Math.min(start + size <= limit - edge ? start : start - size, limit - size - edge));
    node.style.left = `${fit(menu.x, width, window.innerWidth)}px`;
    node.style.top = `${fit(menu.y, height, window.innerHeight)}px`;
    if (!node.contains(document.activeElement) || document.activeElement === node) {
      (node.querySelector<HTMLElement>("button:enabled") ?? node).focus({ preventScroll: true });
    }
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && (popup.current?.contains(event.target)
        || (event.type === "pointerdown" && menu.trigger?.getAttribute("aria-expanded") === "true" && menu.trigger.contains(event.target)))) return;
      close(false);
    };
    const dismiss = () => close(false);
    document.addEventListener("pointerdown", dismissOutside, true);
    window.addEventListener("scroll", dismissOutside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      window.removeEventListener("scroll", dismissOutside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [menu, close]);

  const menuButton = menu?.onHorizontal ? menu.trigger : null;
  useLayoutEffect(() => {
    if (!menuButton) return;
    menuButton.setAttribute("aria-expanded", "true");
    return () => menuButton.setAttribute("aria-expanded", "false");
  }, [menuButton]);
  const dismiss = () => close(true);

  const activate = async (action: MenuAction) => {
    if (action.keepOpen) {
      // Flip the shown state right away; the real state comes from `run`.
      setMenu((m) => m && {
        ...m,
        groups: m.groups.map((g) => g.map((a) => (a === action && a.checked !== undefined ? { ...a, checked: !a.checked } : a))),
      });
    } else {
      close(true);
    }
    try {
      await action.run();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not complete this action.");
    }
  };

  return (
    <ContextMenu.Provider value={open}>
      <DismissContextMenu.Provider value={dismiss}>{children}</DismissContextMenu.Provider>
      {menu && createPortal(
        <div className="context-menu" role="menu" aria-label={menu.label} key={menu.label} ref={popup} tabIndex={-1}
          onContextMenu={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Tab") { close(true); return; }
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close(true);
              return;
            }
            if (menu.onHorizontal && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
              event.preventDefault();
              menu.onHorizontal(event.key === "ArrowLeft" ? -1 : 1);
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled")];
            if (items.length === 0) return;
            const focused = items.indexOf(document.activeElement as HTMLButtonElement);
            const next = event.key === "Home" ? 0 : event.key === "End" || (focused === -1 && event.key === "ArrowUp") ? items.length - 1
              : (focused + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
            items[next].focus();
          }}
        >
          {menu.groups.map((group, index) => group.every((action) => action.swatch !== undefined) ? (
            <div role="group" className="context-menu-group context-menu-swatches" key={index} aria-label="Colour">
              {group.map((action) => (
                <button key={action.label} type="button" role="menuitemradio" tabIndex={-1} title={action.label} aria-label={action.label}
                  aria-checked={!!action.checked} className={`menu-swatch${action.swatch ? "" : " none"}${action.checked ? " current" : ""}`}
                  style={action.swatch ? { "--swatch": action.swatch } as CSSProperties : undefined}
                  disabled={action.disabled} onClick={() => void activate(action)} />
              ))}
            </div>
          ) : (
            <div role="group" className="context-menu-group" key={index}>
              {group.map((action) => (
                <button key={action.label} type="button" role={action.checked === undefined ? "menuitem" : "menuitemcheckbox"} tabIndex={-1}
                  aria-checked={action.checked} aria-keyshortcuts={action.keyShortcut}
                  className={[action.danger && "danger", action.checked !== undefined && "menu-check"].filter(Boolean).join(" ") || undefined}
                  disabled={action.disabled} onClick={() => void activate(action)}>
                  {action.checked !== undefined && <span className="menu-check-mark" aria-hidden>{action.checked ? "✓" : ""}</span>}
                  <span>{action.label}</span>
                  {action.shortcut && <kbd aria-hidden="true">{action.shortcut}</kbd>}
                </button>
              ))}
            </div>
          ))}
        </div>, document.body)}
    </ContextMenu.Provider>
  );
}
