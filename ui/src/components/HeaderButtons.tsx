import { useState } from "react";
import { useChangeProfile, useClearGameCache, useOpenKnownFolder, useOpenUrl } from "../api";
import type { KnownFolder } from "../bindings";
import { Modal } from "../features/modlists/Modal";
import { DISCORD_URL, MANAGER_MODDB_URL } from "../features/help/HelpDialog";
import { GITHUB_URL } from "../features/help/ManagerChangelog";
import { useContextMenu } from "./ContextMenu";
import { Icon, iconNames, type IconName } from "./Icon";
import { useLayoutPreference } from "./SplitWorkspace";
import { toast, useErrorToast } from "./Toast";
import { pageActions, type Page } from "./pageActions";

const folders: Record<KnownFolder, string> = {
  mods: "Open Mods folder", modConfig: "Open mod configs folder", modsByServer: "Open server mods folder",
  data: "Open game data folder", game: "Open game installation folder", saves: "Open saved worlds folder",
  worldBackups: "Open world backups folder", dataBackups: "Open data backups folder", logs: "Open game logs folder",
  manager: "Open manager folder", modlists: "Open modlists folder", appLogs: "Open manager logs folder",
  appLogFile: "Open today’s manager log",
};

type Button = { icon: IconName; text: string; action: string };
type Action = { id: string; label: string; run: () => void };
type Group = { name: string; items: Action[] };

function readButtons(saved: string): Button[] {
  try {
    const list = JSON.parse(saved);
    if (Array.isArray(list)) return list.filter((b) => b && iconNames.includes(b.icon)
      && typeof b.text === "string" && typeof b.action === "string");
  } catch { /* Invalid layout, start empty. */ }
  return [];
}

export function HeaderButtons({ pages, profiles, navigate, globals }: {
  pages: Record<Page, { title: string }>;
  profiles: string[];
  navigate: (page: Page, action?: string) => void;
  globals: Action[];
}) {
  const [saved, save] = useLayoutPreference<string>("header-buttons", "[]");
  const buttons = readButtons(saved);
  const [editing, setEditing] = useState<number | null>(null);
  const menu = useContextMenu();
  const open = useOpenKnownFolder();
  const clear = useClearGameCache();
  const change = useChangeProfile();
  const url = useOpenUrl();
  useErrorToast(open.error ?? clear.error ?? change.error ?? url.error);
  const tabs = Object.keys(pages) as Page[];
  const groups: Group[] = [
    { name: "Folders and logs", items: (Object.keys(folders) as KnownFolder[]).map((key) => ({
      id: "folder/" + key, label: folders[key], run: () => open.mutate(key),
    })) },
    { name: "Manager", items: [...globals,
      { id: "clear", label: "Clear game mod cache now", run: () => {
        if (!clear.isPending) clear.mutate(undefined, { onSuccess: () => toast.success("Game mod cache cleared.") });
      } },
      { id: "discord", label: "Open Discord", run: () => url.mutate(DISCORD_URL) },
      { id: "github", label: "Open GitHub", run: () => url.mutate(GITHUB_URL) },
      { id: "site", label: "Open manager on Mod DB", run: () => url.mutate(MANAGER_MODDB_URL) },
    ] },
    { name: "Go to", items: tabs.map((p) => ({ id: "page/" + p, label: pages[p].title, run: () => navigate(p) })) },
    { name: "Switch profile", items: profiles.map((name) => ({
      id: "profile/" + name, label: "Switch to " + name, run: () => change.mutate({ action: "switch", name }),
    })) },
    ...tabs.map((p) => ({ name: pages[p].title, items: Object.entries(pageActions[p]).map(([key, label]) => ({
      id: p + "/" + key, label, run: () => navigate(p, key),
    })) })),
  ];
  const byId = new Map(groups.flatMap((g) => g.items.map((a) => [a.id, a] as const)));
  const move = (from: number, to: number) => {
    const next = [...buttons];
    next.splice(to, 0, ...next.splice(from, 1));
    save(JSON.stringify(next));
  };
  return <>
    <button className="icon-button add-shortcut" type="button" aria-label="Add custom button" title="Add custom button"
      onClick={() => setEditing(buttons.length)}><Icon name="plus" /></button>
    {buttons.length > 0 && <div className="header-buttons" role="group" aria-label="Custom buttons">
      {buttons.map((button, i) => {
        const action = byId.get(button.action);
        const label = action?.label ?? "Action unavailable";
        return <button type="button" key={i} title={label + " · Right-click to customize"} aria-label={button.text || label}
          onClick={() => action ? action.run() : setEditing(i)}
          onContextMenu={(event) => menu(event, "Custom button", [[
            { label: "Edit button…", run: () => setEditing(i) },
            { label: "Move left", disabled: !i, run: () => move(i, i - 1) },
            { label: "Move right", disabled: i === buttons.length - 1, run: () => move(i, i + 1) },
            { label: "Remove button", danger: true, run: () => save(JSON.stringify(buttons.filter((_, n) => n !== i))) },
          ]])}>
          <Icon name={button.icon} size={16} />{button.text && <span>{button.text}</span>}
        </button>;
      })}
    </div>}
    {editing !== null && <ButtonEditor initial={buttons[editing]} groups={groups} close={() => setEditing(null)}
      apply={(button) => {
        const next = [...buttons];
        next[editing] = button;
        save(JSON.stringify(next));
        setEditing(null);
      }} />}
  </>;
}

function ButtonEditor({ initial, groups, close, apply }: {
  initial?: Button; groups: Group[]; close: () => void; apply: (b: Button) => void;
}) {
  const [icon, setIcon] = useState<IconName>(initial?.icon ?? "folder");
  const [text, setText] = useState(initial?.text ?? "");
  const [action, setAction] = useState(initial?.action ?? "folder/mods");
  const [filter, setFilter] = useState("");
  const matches = groups.map((group) => ({ ...group, items: group.items.filter((item) =>
    (group.name + " " + item.label).toLowerCase().includes(filter.trim().toLowerCase())) })).filter((g) => g.items.length);
  const selected = matches.flatMap((g) => g.items).find((item) => item.id === action);
  return <Modal title={initial ? "Edit custom button" : "Add custom button"} onClose={close}>
    <form className="button-editor" onSubmit={(e) => {
      e.preventDefault();
      if (selected) apply({ icon, text: text.trim(), action });
    }}>
      <fieldset><legend>Symbol</legend>
        {iconNames.map((name) => {
          const title = name.replace(/([A-Z])/g, " $1").toLowerCase();
          return <button type="button" className="icon-button" key={name} title={title} aria-label={title}
            aria-pressed={name === icon} onClick={() => setIcon(name)}><Icon name={name} /></button>;
        })}
      </fieldset>
      <label>Button text<input autoFocus maxLength={40} placeholder="Leave blank for symbol only" value={text} onChange={(e) => setText(e.target.value)} /></label>
      <label>Find an action<input type="search" value={filter} placeholder="Search actions…" onChange={(e) => setFilter(e.target.value)} /></label>
      <label>Action<select value={selected ? action : ""} onChange={(e) => setAction(e.target.value)}>
        {!selected && <option value="" disabled>{matches.length ? "Choose an action…" : "No matching actions"}</option>}
        {matches.map((g) => <optgroup key={g.name} label={g.name}>
          {g.items.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </optgroup>)}
      </select></label>
      <p className="muted small">Actions use the active profile and current selection. Right-click a saved button to edit, move or remove it.</p>
      <div className="modal-actions">
        <button type="button" disabled title="Preview"><Icon name={icon} size={16} />{text.trim()}</button>
        <div className="header-spacer" />
        <button type="button" onClick={close}>Cancel</button>
        <button className="primary" type="submit" disabled={!selected}>{initial ? "Save changes" : "Add button"}</button>
      </div>
    </form>
  </Modal>;
}
