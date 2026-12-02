import { useEffect, useRef, useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { GroupedList } from "@/components/ui/grouped-list";
import { SettingsGroup } from "@/components/settings/settings-group";
import { formatDay } from "@/lib/date";
import { LOCALE_CHOICES, appLocale, localeOverride, setLocaleOverride } from "@/lib/locale";
import { formatMoney } from "@/lib/transactions";

// The browser's format by its name in the menu, else its tag ("pt-BR").
const browserFormat = () => {
  const locale = appLocale();
  return LOCALE_CHOICES.find(([code]) => code === locale)?.[1] ?? locale;
};

// How numbers and dates are written. Follows the browser unless picked here (this device only).
export function FormatsSection({
  // Back to this menu after the reload, so focus and scroll aren't lost.
  reload = () => {
    window.location.hash = "formats";
    window.location.reload();
  },
}: {
  reload?: () => void;
}) {
  const [value, setValue] = useState(localeOverride);
  const [failed, setFailed] = useState(false);
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (window.location.hash === "#formats") select.current?.focus();
  }, []);
  const label = LOCALE_CHOICES.find(([code]) => code === value)?.[1];
  return (
    <SettingsGroup
      id="formats"
      title="Number and date format"
      footer={
        <>
          Example:{" "}
          <span className="font-figure text-foreground">
            {/* A real minus, as in the transaction list. */}−{formatMoney(1234.5, "EUR")}
          </span>{" "}
          on <span className="text-foreground">{formatDay("2026-03-03")}</span>.{" "}
          {value ? "Only on this device." : `Follows your browser (${browserFormat()}).`}
        </>
      }
    >
      <GroupedList>
        {/* An iOS value row; the native picker lies invisibly over all of it (as DateField). */}
        <div className="relative flex min-h-11 items-center gap-3 px-4 py-2.5 transition-colors focus-within:outline-2 focus-within:outline-ring hover:bg-accent active:bg-accent">
          <span aria-hidden className="text-[0.9375rem] text-foreground">
            Format
          </span>
          <span aria-hidden className="min-w-0 flex-1 truncate text-right text-muted-foreground">
            {label}
          </span>
          <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <select
            ref={select}
            aria-labelledby="formats-heading"
            value={value}
            onChange={(e) => {
              const saved = setLocaleOverride(e.target.value);
              setFailed(!saved);
              // Only show a choice that took effect; the figures keep the old format otherwise.
              if (saved) setValue(e.target.value);
              // Every figure on the page re-renders in the new format.
              if (saved) reload();
            }}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          >
            {LOCALE_CHOICES.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </GroupedList>
      {failed && (
        <p role="alert" className="mt-3 px-4 text-sm text-negative">
          Couldn&apos;t save on this device: the browser blocks site storage.
        </p>
      )}
    </SettingsGroup>
  );
}
