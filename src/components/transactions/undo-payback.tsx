import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { undoChanges } from "@/lib/payback";
import { fetchPaybackEffects } from "@/lib/payback-query";
import { txId, type TxKey } from "@/lib/transactions";
import { useUndoPaybackMutation } from "./mutations";

/** "Undo payback": first lists everything that changes, then asks for a second press. */
export function UndoPayback({
  payment,
  label = "Undo payback",
  onUndone,
}: {
  payment: TxKey;
  label?: string;
  onUndone?: () => void;
}) {
  const undo = useUndoPaybackMutation(useQueryClient());
  // Two clicks before the screen draws again would both undo, and the second one fail.
  const started = useRef(false);
  const confirm = () => {
    if (started.current) return;
    started.current = true;
    undo.mutate(
      { payment, forget: false },
      {
        onSuccess: () => onUndone?.(),
        onError: () => {
          started.current = false;
        },
      },
    );
  };
  const [asking, setAsking] = useState(false);
  const effects = useQuery({
    queryKey: ["payback-effects", txId(payment)],
    queryFn: () => fetchPaybackEffects(payment),
    enabled: asking,
    // Read again on every opening: a bill may have changed since.
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  if (!asking)
    return (
      <Button variant="secondary" onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  return (
    <div role="group" aria-label={label} className="w-full space-y-3 text-sm">
      {effects.isError ? (
        <Alert>Couldn't load what this changes. Try again later.</Alert>
      ) : !effects.data ? (
        <div role="status" aria-label="Loading what changes">
          <Skeleton className="h-12" />
        </div>
      ) : (
        <div>
          <p className="font-medium text-foreground">If you undo this:</p>
          <ul aria-label="What changes" className="mt-1 list-disc space-y-1 pl-5 font-figure">
            {undoChanges(
              effects.data.payment,
              effects.data.uses,
              effects.data.bills,
              effects.data.stillLinked,
            ).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex gap-2">
        <Button
          // Off after a success too: the row stays until the list reloads, with nothing left to undo.
          disabled={!effects.data || undo.isPending || undo.isSuccess}
          onClick={confirm}
        >
          {label}
        </Button>
        <Button variant="ghost" disabled={undo.isPending} onClick={() => setAsking(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}
