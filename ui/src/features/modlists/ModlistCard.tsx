import type { MouseEvent, ReactNode, Ref } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { iconThemeClass, ModlistIcon, nerdGlyph } from "./ModlistIcon";

/** A modlist card: an optional icon beside the title, then the facts. */
export function ModlistCard({ title, icon, iconColor, kindIcon, showIconSlot = false, rows, facts, date, badges, followers, following, published, stacked, selected, buttonRef, onSelect, onLoad, onContextMenu }: {
  title: string;
  /** How many players follow this list: a people icon and the count in the top right corner. */
  followers?: number;
  /** Follows an online modlist: a small icon in the top right corner. */
  following?: boolean;
  /** A group of modlists: drawn as a stack, with two card edges peeking out behind it. */
  stacked?: boolean;
  /** One of your published modlists: a thicker colored border and a cloud in the corner. */
  published?: boolean;
  /** Chosen Nerd Font icon name; `null` shows `kindIcon`. */
  icon?: string | null;
  /** Color theme id; `null` = default colors. */
  iconColor?: string | null;
  kindIcon?: IconName;
  showIconSlot?: boolean;
  rows: ReactNode[];
  facts: string[];
  date?: string;
  badges?: ReactNode;
  selected: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
  onLoad?: () => void;
  onContextMenu: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <li className={`modlist-card-item${stacked ? " stacked" : ""}`}>
      <button
        ref={buttonRef}
        type="button"
        className={`mod-card modlist-card${published ? " published" : following ? " following" : ""}${selected ? " selected" : ""}`}
        title={title}
        aria-pressed={selected}
        aria-haspopup="menu"
        onClick={onSelect}
        onContextMenu={onContextMenu}
        onDoubleClick={onLoad}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !onLoad) return;
          event.preventDefault();
          if (!event.repeat) onLoad();
        }}
      >
        <span className="modlist-card-head">
          {(showIconSlot || kindIcon) && (
            <span className="modlist-card-icon-slot" aria-hidden="true">
              {(nerdGlyph(icon) || kindIcon) && (
                <span className={"modlist-card-icon" + iconThemeClass(iconColor)}>
                  <ModlistIcon icon={icon} fallback={kindIcon} />
                </span>
              )}
            </span>
          )}
          <span className="card-title">{title}</span>
          {(!!followers || following || published) && (
            <span className="modlist-card-corner">
              {!!followers && (
                <span className="card-followers" title={`${followers} ${followers === 1 ? "player follows" : "players follow"} this modlist`} aria-label={`${followers} following`}>
                  <Icon name="community" />
                  <strong>{followers}</strong>
                </span>
              )}
              {following && (
                <span className="card-following" title="Following" aria-label="Following">
                  <Icon name="follow" />
                </span>
              )}
              {published && (
                <span className="card-published" title="Published" aria-label="Published">
                  <Icon name="published" />
                </span>
              )}
            </span>
          )}
        </span>
        <span className="modlist-card-foot">
          <span className="modlist-card-foot-meta">
            <span className="modlist-card-lines">
              {rows.map((row, i) => <span key={i} className="small">{row}</span>)}
            </span>
            <span className="modlist-card-foot-line">
              {badges && <span className="modlist-card-badges">{badges}</span>}
              <span className="muted small">{[...facts, date].filter(Boolean).join(" · ")}</span>
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}
