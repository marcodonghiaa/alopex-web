import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The phone top bar's right-hand slot, where a page puts its main action (iOS's bar button). */
export const PHONE_BAR_ACTION_ID = "phone-bar-action";
/** The phone top bar's title slot: filled, it replaces the page's menu name. */
export const PHONE_BAR_TITLE_ID = "phone-bar-title";

function InSlot({ id, children }: { id: string; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(id)), [id]);
  return slot ? createPortal(children, slot) : null;
}

/** Shows `children` in the phone top bar's action slot, while the page that renders it is open. */
export function PhoneBarAction({ children }: { children: ReactNode }) {
  return <InSlot id={PHONE_BAR_ACTION_ID}>{children}</InSlot>;
}

/** The phone top bar's title while the page that renders it is open (shown once its large title
 *  has scrolled under), e.g. "Activity · Nov 2026" so the month stays in view. */
export function PhoneBarTitle({ children }: { children: ReactNode }) {
  return <InSlot id={PHONE_BAR_TITLE_ID}>{children}</InSlot>;
}
