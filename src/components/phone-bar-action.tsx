import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The phone top bar's right-hand slot, where a page puts its main action (iOS's bar button). */
export const PHONE_BAR_ACTION_ID = "phone-bar-action";

/** Shows `children` in the phone top bar's action slot, while the page that renders it is open. */
export function PhoneBarAction({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(PHONE_BAR_ACTION_ID)), []);
  return slot ? createPortal(children, slot) : null;
}
