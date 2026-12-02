import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { DeleteAccount } from "@/components/settings/delete-account";
import { TwoFactorSection } from "@/components/settings/two-factor-section";
import { ExportData } from "@/components/settings/export-data";
import { FormatsSection } from "@/components/settings/formats-section";
import { CategoriesSection } from "@/components/settings/categories-section";
import { RulesSection } from "@/components/settings/rules-section";
import { MenuPagesSection } from "@/components/settings/menu-pages-section";
import { SettingsMenuList, SettingsPageFrame } from "@/components/settings/settings-nav";
import {
  GetTheAppSection,
  HealthSection,
  NotificationsSection,
} from "@/components/health/health-section";
import { isDemoMode } from "@/lib/demo/mode";
import { Link, useRouterState } from "@tanstack/react-router";
import { IMPORT_HISTORY_KEY, ImportWizard } from "@/components/import/import-wizard";
import { useIsMutating } from "@tanstack/react-query";
import { ImportStatement } from "@/components/transactions/import-statement";
import { SettingsGroup } from "@/components/settings/settings-group";
import { GroupedList } from "@/components/ui/grouped-list";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useMediaQuery } from "@/lib/use-is-mobile";
import type { ImportKind } from "@/lib/import/commit";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

/** /settings on a phone: the list of sections (desktop goes straight to Overview). */
export function SettingsIndexPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-8 md:py-12">
      <h1 className="ios-large-title">Settings</h1>
      <SettingsMenuList />
    </div>
  );
}

export function OverviewSettingsPage() {
  return (
    <SettingsPageFrame title="General">
      {/* Health first: it answers "can I trust these numbers?" (#14). */}
      <HealthSection />
      <FormatsSection />
      <NotificationsSection />
      <GetTheAppSection />
    </SettingsPageFrame>
  );
}

export function AppSettingsPage() {
  return (
    <SettingsPageFrame title="App">
      <MenuPagesSection />
    </SettingsPageFrame>
  );
}

export function PersonalizationSettingsPage() {
  return (
    <SettingsPageFrame title="Personalization">
      <CategoriesSection />
      <RulesSection />
    </SettingsPageFrame>
  );
}

// The demo has no real account: a password change or account deletion would do nothing and an
// export would be fake data.
const DemoNote = () => (
  <p className="text-sm text-muted-foreground">
    Not available in the demo: it has no real account.
  </p>
);

export function SecuritySettingsPage() {
  return (
    <SettingsPageFrame title="Security">
      {isDemoMode() ? (
        <DemoNote />
      ) : (
        <div className="space-y-4">
          <ChangePasswordForm />
          <TwoFactorSection />
        </div>
      )}
    </SettingsPageFrame>
  );
}

export function AccountSettingsPage() {
  return (
    <SettingsPageFrame title="Account">
      {isDemoMode() ? (
        <DemoNote />
      ) : (
        <div className="space-y-4">
          <ExportData />
          <DeleteAccount />
        </div>
      )}
    </SettingsPageFrame>
  );
}

// The history import's start, from the links on Net worth (#net-worth) and Spending (#spending).
const HASH_KIND: Record<string, ImportKind | undefined> = {
  "net-worth": "net_worth",
  spending: "spend",
};

const ROW =
  "flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left text-[0.9375rem] text-foreground transition-colors hover:bg-accent active:bg-accent";
const Chevron = () => (
  <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
);

/** Every import in one place; each page links here (Activity also opens the statement import). */
export function ImportSettingsPage() {
  const hash = useRouterState({ select: (st) => st.location.hash });
  const [history, setHistory] = useState(() => HASH_KIND[hash]);
  const [statement, setStatement] = useState(false);
  const wide = useMediaQuery("(min-width: 768px)");
  const importing = useIsMutating({ mutationKey: IMPORT_HISTORY_KEY }) > 0;
  const rowButton = (label: string, onClick: () => void) => (
    <button type="button" aria-haspopup="dialog" onClick={onClick} className={ROW}>
      <span className="flex-1">{label}</span>
      <Chevron />
    </button>
  );
  const rowLink = (label: string, to: "/portfolio" | "/crypto" | "/splitwise") => (
    <Link to={to} className={ROW}>
      <span className="flex-1">{label}</span>
      <Chevron />
    </Link>
  );
  return (
    <SettingsPageFrame title="Import">
      <SettingsGroup
        id="import-sources"
        title="Import from"
        footer="Trades import from the + on Portfolio and Crypto. Statements and trades skip what's already saved; history replaces the months it covers."
      >
        <GroupedList>
          {rowButton("Bank statement", () => setStatement(true))}
          {rowButton("Net worth history", () => setHistory("net_worth"))}
          {rowButton("Spending history", () => setHistory("spend"))}
          {rowLink("Stock trades", "/portfolio")}
          {rowLink("Crypto trades", "/crypto")}
          {rowLink("Splitwise", "/splitwise")}
        </GroupedList>
      </SettingsGroup>
      {/* The row above is its trigger, so the dialog's own stays hidden. */}
      <ImportStatement open={statement} onOpenChange={setStatement} triggerClassName="hidden" />
      {/* Not while an import or undo runs: closing would drop it mid-way (as the statement dialog). */}
      <Sheet open={!!history} onOpenChange={(open) => !open && !importing && setHistory(undefined)}>
        <SheetContent
          side={wide ? "right" : "bottom"}
          aria-describedby={undefined}
          closeDisabled={importing}
          className={
            wide
              ? "gap-0 overflow-y-auto bg-background p-6 sm:max-w-xl [&>button]:size-11"
              : "max-h-[88dvh] gap-0 overflow-y-auto rounded-t-xl border-0 bg-background px-4 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [&>button]:size-11"
          }
        >
          {!wide && (
            <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
          )}
          <SheetHeader className="mb-4 text-left">
            <SheetTitle className="text-xl">Import history</SheetTitle>
          </SheetHeader>
          {history && <ImportWizard key={history} initialKind={history} />}
        </SheetContent>
      </Sheet>
    </SettingsPageFrame>
  );
}
