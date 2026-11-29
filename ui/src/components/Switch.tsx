import type { MouseEvent } from "react";

/** Rounded on/off toggle (role="switch"), used by the config editor and the mod list. */
export function Switch({ id, label, checked, disabled, onChange, onClick }: {
  id?: string;
  label?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      className="switch"
      onClick={(e) => {
        onClick?.(e);
        onChange(!checked);
      }}
    >
      <span className="switch-thumb" />
    </button>
  );
}
