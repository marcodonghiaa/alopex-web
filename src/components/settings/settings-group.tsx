import type { ReactNode } from "react";
import { SectionTitle } from "@/components/ui/grouped-list";

/**
 * A settings section, iOS Settings shape: the title above, the rows, then any explanation as a
 * muted footnote under them (not a paragraph between title and rows), like the More sheet's email.
 */
export function SettingsGroup({
  id,
  title,
  action,
  footer,
  className,
  children,
}: {
  /** Anchor for links (#formats); the heading gets `${id}-heading`. */
  id: string;
  title: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className={className ?? "scroll-mt-20 md:scroll-mt-6"}
    >
      <SectionTitle id={`${id}-heading`} action={action}>
        {title}
      </SectionTitle>
      {children}
      {footer && <div className="px-4 pt-1.5 text-xs text-muted-foreground">{footer}</div>}
    </section>
  );
}
