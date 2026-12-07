import { useEffect, useState } from "react";
import { modInitials } from "../lib/initials";

/**
 * A mod's icon, or its initials (one or two letters) when it has none or the picture fails to
 * load, so the icon spot is never left empty.
 */
export function ModIcon({ url, name, className, lazy = true }: {
  url: string | null | undefined;
  name: string;
  className: string;
  lazy?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (!url || failed) {
    return (
      <span className={`${className} placeholder`} aria-hidden="true">
        {modInitials(name)}
      </span>
    );
  }
  return (
    <img
      className={className}
      src={url}
      alt=""
      loading={lazy ? "lazy" : undefined}
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}
