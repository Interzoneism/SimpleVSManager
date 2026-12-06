import type { ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { useLayoutPreference } from "../../components/SplitWorkspace";

/**
 * A titled section of the Installed mods details panel. The title collapses it; the choice is
 * remembered (per section, not per mod) so it stays the same as you click through mods.
 */
export function DetailsSection({ id, title, aside, defaultCollapsed = false, className, children }: {
  /** Key for the remembered open/closed state. */
  id: string;
  title: string;
  /** Shown at the right of the title row (only while expanded). */
  aside?: ReactNode;
  defaultCollapsed?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useLayoutPreference(`details-section:${id}`, defaultCollapsed);
  return (
    <section className={`details-section collapsible${collapsed ? " collapsed" : ""}${className ? ` ${className}` : ""}`}>
      <div className="details-section-head">
        <h3>
          <button type="button" className="details-section-toggle" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
            <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={15} />{title}
          </button>
        </h3>
        {!collapsed && aside}
      </div>
      {!collapsed && children}
    </section>
  );
}
