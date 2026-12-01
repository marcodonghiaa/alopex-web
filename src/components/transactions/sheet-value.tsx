import type { ReactNode } from "react";
import { ChevronRight, Loader2 } from "lucide-react";

/**
 * One look for every value in the transaction sheet's list (iOS settings row): the value in muted
 * text, then a chevron that says it opens. `saving` adds a small spinner while a change saves.
 */
export function SheetValue({
  children,
  saving = false,
}: {
  children: ReactNode;
  saving?: boolean;
}) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
      <span className="truncate">{children}</span>
      {saving && (
        <Loader2
          data-testid="picker-spinner"
          aria-hidden
          className="size-3 shrink-0 animate-spin"
        />
      )}
      <ChevronRight aria-hidden className="-mr-1 size-4 shrink-0 opacity-60" />
    </span>
  );
}
