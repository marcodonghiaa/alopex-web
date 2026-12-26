import type { ComponentType } from "react";
import { ICONS, type IconName } from "./icon-set";

export { isIconName } from "./icon-set";

export type IconProps = { className?: string; "aria-label"?: string };
export type IconComponent = ComponentType<IconProps>;

/** One named Lucide icon, in the text colour; decorative unless given an aria-label. */
export function Icon({ name, className, "aria-label": label }: IconProps & { name: IconName }) {
  const Drawing = ICONS[name];
  return (
    <Drawing
      className={className ?? "size-6"}
      data-icon={name}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

/** A component for one icon, for places that take an icon component (navigation). */
export function iconOf(name: IconName): IconComponent {
  const Named = (props: IconProps) => <Icon name={name} {...props} />;
  Named.displayName = `Icon(${name})`;
  return Named;
}
