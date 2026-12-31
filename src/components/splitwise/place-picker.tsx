import { useEffect, useId, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { GroupedList } from "@/components/ui/grouped-list";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { parseOwed } from "@/lib/account-types";
import { ambiguousNumberHint, inputNumber } from "@/lib/locale";
import {
  fetchPlaceOptions,
  placePlan,
  type MoneyToPlace,
  type PlaceOption,
} from "@/lib/not-placed";
import { money } from "@/lib/splits";
import { formatBookingDateShort as day, txId } from "@/lib/transactions";
import { useIsMobile } from "@/lib/use-is-mobile";

type OnPlace = (item: MoneyToPlace, option: PlaceOption, amount: number) => void;

/** "Choose a payment": which of your payments the money was for, then what that changes. */
export function PlacePicker({
  item,
  saving,
  onClose,
  onPlace,
  onClosed,
}: {
  item: MoneyToPlace | null;
  saving: boolean;
  onClose: () => void;
  onPlace: OnPlace;
  /** The sheet is gone: prevent the default to say yourself where focus goes. */
  onClosed: (e: Event) => void;
}) {
  const isMobile = useIsMobile();
  // The last one stays while the sheet slides away.
  const last = useRef(item);
  if (item) last.current = item;
  const shown = item ?? last.current;
  return (
    <Sheet open={item !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        aria-describedby={undefined}
        onCloseAutoFocus={onClosed}
        className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-xl border-0 bg-background p-0 pb-[env(safe-area-inset-bottom)] md:max-h-none md:w-full md:max-w-md md:rounded-none md:border-l [&>button]:size-11"
      >
        <div
          aria-hidden
          className="mx-auto mt-2 h-1 w-9 rounded-full bg-muted-foreground/40 md:hidden"
        />
        {shown && (
          <Steps
            key={txId(shown.payback)}
            item={shown}
            open={item !== null}
            saving={saving}
            onPlace={onPlace}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function Steps({
  item,
  open,
  saving,
  onPlace,
}: {
  item: MoneyToPlace;
  /** False while the sheet slides away. */
  open: boolean;
  saving: boolean;
  onPlace: OnPlace;
}) {
  const { payback } = item;
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [option, setOption] = useState<PlaceOption | null>(null);
  // One read for a typed word, not one per letter.
  useEffect(() => {
    const wait = setTimeout(() => setSearch(typed.trim()), 250);
    return () => clearTimeout(wait);
  }, [typed]);
  const options = useQuery({
    // Under "splits": a changed split changes what fits here.
    queryKey: ["splits", "place-options", txId(payback), payback.not_placed, search],
    queryFn: () => fetchPlaceOptions(item, search),
    enabled: open,
    gcTime: 0,
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <SheetHeader className="items-center px-12 pt-4 pb-5 text-center md:pt-8">
        <SheetTitle className="text-base font-medium">
          Where does this{" "}
          <span className="font-figure">{money(payback.not_placed, payback.currency)}</span> go?
        </SheetTitle>
        <p className="text-sm text-muted-foreground">
          From {payback.contact}, {day(payback.booking_date)}
        </p>
      </SheetHeader>
      <div className="space-y-4 px-4 pb-6">
        {option ? (
          <Confirm
            key={txId(option)}
            item={item}
            option={option}
            saving={saving}
            onBack={() => setOption(null)}
            onPlace={onPlace}
          />
        ) : (
          <>
            <Input
              type="search"
              onGround
              aria-label="Search your payments"
              placeholder="Search your payments"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            {options.isError ? (
              <div className="space-y-2">
                <Alert>Couldn't load your payments.</Alert>
                <Button variant="quiet" onClick={() => void options.refetch()}>
                  Try again
                </Button>
              </div>
            ) : !options.data ? (
              <div role="status" aria-label="Loading your payments">
                <Skeleton className="h-40" />
              </div>
            ) : options.data.options.length === 0 ? (
              <p role="status" className="text-sm text-muted-foreground">
                {search ? "No payment of yours matches." : "You have no payment this can go on."}
              </p>
            ) : (
              <>
                <GroupedList>
                  <ul aria-label="Payments" className="divide-y divide-hairline">
                    {options.data.options.map((o) => (
                      <li key={txId(o)}>
                        <button
                          type="button"
                          onClick={() => setOption(o)}
                          className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-sm transition-colors hover:bg-accent"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{o.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {day(o.booking_date)}
                              {o.open > 0 && (
                                <>
                                  {" · "}
                                  {payback.contact} owes{" "}
                                  <span className="font-figure">{money(o.open, o.currency)}</span>
                                </>
                              )}
                            </span>
                          </span>
                          <span className="font-figure shrink-0">
                            {money(o.amount, o.currency)}
                          </span>
                          <ChevronRight
                            aria-hidden
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                        </button>
                      </li>
                    ))}
                  </ul>
                </GroupedList>
                {options.data.more && (
                  <p className="text-sm text-muted-foreground">
                    {search
                      ? "These are the newest that match. Type more to find an older one."
                      : "These are your newest payments. Search to find an older one."}
                  </p>
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

const amountText = (value: number) => inputNumber(value, 2, Number.isInteger(value) ? 0 : 2);

/** What putting the money here changes, said before the tap that saves it. */
function Confirm({
  item,
  option,
  saving,
  onBack,
  onPlace,
}: {
  item: MoneyToPlace;
  option: PlaceOption;
  saving: boolean;
  onBack: () => void;
  onPlace: OnPlace;
}) {
  const { payback } = item;
  const id = useId();
  const [text, setText] = useState(() => {
    const { most } = placePlan(payback.not_placed, option, null);
    return most ? amountText(most) : "";
  });
  const amount = parseOwed(text);
  const plan = placePlan(payback.not_placed, option, amount);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const inBill = (value: number) => (
    <span className="font-figure">{money(value, option.currency)}</span>
  );
  const problem =
    plan.problem === "no-rate"
      ? "There is no exchange rate for the day this money came, so it can't go here."
      : plan.problem === "too-much"
        ? `Up to ${money(plan.most, payback.currency)} fits here.`
        : plan.problem === "amount"
          ? (ambiguousNumberHint(text) ?? "Type an amount.")
          : plan.problem === "too-little"
            ? `This is less than the smallest amount in ${option.currency}. Type more.`
            : null;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (plan.problem === null && amount !== null && !saving) onPlace(item, option, amount);
      }}
    >
      <Button variant="ghost" className="-ml-2 px-2" disabled={saving} onClick={onBack}>
        <ChevronLeft aria-hidden /> Back
      </Button>
      <div>
        <h3 ref={heading} tabIndex={-1} className="text-lg font-semibold break-words outline-none">
          {option.name}
        </h3>
        <p className="text-sm text-muted-foreground">
          {day(option.booking_date)}, {inBill(option.amount)}
        </p>
      </div>
      {plan.problem !== "no-rate" && (
        <div>
          <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
            Amount in {payback.currency}
          </label>
          <Input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className="font-figure"
            value={text}
            aria-invalid={problem !== null}
            aria-describedby={`${id}-result`}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      )}
      <div id={`${id}-result`} role="status" className="space-y-1 text-sm">
        {plan.problem !== null ? (
          <p className="text-negative">{problem}</p>
        ) : (
          <>
            {plan.paid > 0 && (
              <p>
                {inBill(plan.paid)} pays{" "}
                {plan.paid < option.open ? <>part of the {inBill(option.open)}</> : "what"}{" "}
                {payback.contact} owes here.
              </p>
            )}
            {plan.mine !== null && (
              <p>
                Your part goes from {inBill(option.mine)} to {inBill(plan.mine)}.
              </p>
            )}
            {plan.left > 0 && (
              <p className="text-muted-foreground">
                <span className="font-figure">{money(plan.left, payback.currency)}</span> is left to
                place after that.
              </p>
            )}
          </>
        )}
      </div>
      <Button type="submit" className="w-full" disabled={plan.problem !== null || saving}>
        {plan.problem === null && amount !== null
          ? `Put ${money(amount, payback.currency)} here`
          : "Put it here"}
      </Button>
    </form>
  );
}
