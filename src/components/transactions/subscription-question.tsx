import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons/icon";

/** "Is this a subscription?": asked in a charge's sheet when the detector isn't sure. */
export function SubscriptionQuestion({
  onAnswer,
  saving,
}: {
  onAnswer: (yes: boolean) => void;
  saving: boolean;
}) {
  return (
    <div role="group" aria-label="Is this a subscription?" className="rounded-lg bg-card p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-foreground"
        >
          <Icon name="subscriptions" className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[0.9375rem] font-medium text-foreground">Is this a subscription?</p>
          <p className="text-sm text-muted-foreground">
            Yes adds it to Subscriptions. Your answer covers every charge from this merchant.
          </p>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <Button
          variant="secondary"
          className="flex-1"
          disabled={saving}
          onClick={() => onAnswer(false)}
        >
          No
        </Button>
        <Button className="flex-1" disabled={saving} onClick={() => onAnswer(true)}>
          Yes
        </Button>
      </div>
    </div>
  );
}

/** After an answer, until the sheet closes: what happened, and Undo for a No. */
export function SubscriptionAnswered({ yes, onUndo }: { yes: boolean; onUndo: () => void }) {
  return (
    <div
      role="status"
      className="flex min-h-12 items-center justify-between gap-3 rounded-lg bg-card px-4 py-2 text-sm"
    >
      <span className="text-foreground">
        {yes ? "Added to Subscriptions" : "Marked as not a subscription"}
      </span>
      {!yes && (
        <Button variant="ghost" size="sm" className="min-h-11" onClick={onUndo}>
          Undo
        </Button>
      )}
    </div>
  );
}
