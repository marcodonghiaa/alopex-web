import { useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { paybackMessage } from "@/lib/payback";
import { money } from "@/lib/splits";
import type { TxKey } from "@/lib/transactions";
import { useDebtors } from "@/lib/use-debtors";
import { paybackToastId, useRecordPaybackMutation, useUndoPaybackMutation } from "./mutations";

/** Asks who paid you back, among the people who owe you, and records it for one payment. */
export function PaybackForm({
  payment,
  amount,
  transferAnswer,
  onClose,
}: {
  payment: TxKey;
  /** The payment's amount as text, for the question. */
  amount: string;
  /** The stored answer that says "not income": taken back first, as only income can be a payback. */
  transferAnswer?: string | undefined;
  onClose: () => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const { debtors, ready, failed } = useDebtors();
  const record = useRecordPaybackMutation(queryClient);
  const undo = useUndoPaybackMutation(queryClient);
  const [name, setName] = useState("");
  const debtor = debtors.find((d) => d.name === name);
  // Two clicks before the screen draws again would both save, and the second one fail.
  const saving = useRef(false);

  if (!ready || debtors.length === 0) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground" role="status">
          {failed
            ? "Couldn't load who owes you. Try again later."
            : !ready
              ? "Loading who owes you…"
              : "Nobody owes you anything in Alopex or Splitwise, so there is no payback to record."}
        </p>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!debtor || saving.current) return;
        saving.current = true;
        record.mutate(
          {
            payment,
            contact: debtor.name,
            transferAnswer,
            announce: (result) => {
              // Closed here, on success only: a payment that Undo brings back must not reopen the form.
              onClose();
              toast.success(
                paybackMessage(debtor.name, result, debtor.splitwiseOnly, (v) => money(v, "EUR")),
                {
                  id: paybackToastId(payment),
                  duration: 10_000,
                  action: {
                    label: "Undo",
                    onClick: () => undo.mutate({ payment, forget: result.linked, transferAnswer }),
                  },
                },
              );
            },
          },
          {
            onSettled: () => {
              saving.current = false;
            },
          },
        );
      }}
    >
      <label className="sr-only" htmlFor={id}>
        Who paid you {amount}?
      </label>
      <Select
        id={id}
        className="w-full sm:w-56"
        value={debtor ? name : ""}
        onChange={(e) => setName(e.target.value)}
      >
        <option value="" disabled>
          Choose who paid you
        </option>
        {debtors.map((d) => (
          <option key={d.name} value={d.name}>
            {d.name} · owes {money(d.open, "EUR")}
          </option>
        ))}
      </Select>
      <Button type="submit" disabled={!debtor || record.isPending}>
        Confirm
      </Button>
      <Button variant="ghost" onClick={onClose}>
        Cancel
      </Button>
    </form>
  );
}
