import type { InputHTMLAttributes } from "react";

// On/off switch: a native checkbox with role="switch", drawn as a 51×31 track. Ink when on
// (DESIGN.md: green only means a gain); the off track stays visible on a white row (3:1). The knob
// stays white in both states, as on iOS: a dark knob on the white (dark-mode) ink track read as
// off, so on dark the ink track is dimmed instead (--switch-on in styles.css). Put it inside a <label> or give it aria-label / aria-labelledby.
export function Switch(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role">) {
  return (
    <>
      <input type="checkbox" role="switch" {...props} className="peer sr-only" />
      <span
        aria-hidden
        className="relative h-[31px] w-[51px] shrink-0 rounded-full bg-(--switch-off) transition-colors peer-checked:bg-(--switch-on) peer-focus-visible:ring-2 peer-focus-visible:ring-ring after:absolute after:top-[2px] after:left-[2px] after:size-[27px] after:rounded-full after:bg-white after:shadow-[0_1px_3px_rgb(0_0_0/0.25)] after:transition-transform peer-checked:after:translate-x-5 motion-reduce:transition-none motion-reduce:after:transition-none"
      />
    </>
  );
}
