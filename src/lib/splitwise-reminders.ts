import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { SentToSplitwise, Unplaced } from "@/lib/not-placed";
import { txId, type TxKey } from "@/lib/transactions";

/** Money that now counts toward Splitwise, and that the user still has to record there. */
export interface SplitwiseReminder {
  id: number;
  payback: Unplaced;
  groups: Array<SentToSplitwise>;
}

// Only in this tab's memory: a look at another page keeps it, a reload or a sign-in ends it.
const KEY = ["splitwise-reminders"];
const read = (queryClient: QueryClient) =>
  queryClient.getQueryData<Array<SplitwiseReminder>>(KEY) ?? [];

export function useSplitwiseReminders(): Array<SplitwiseReminder> {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: KEY,
    queryFn: () => read(queryClient),
    initialData: () => read(queryClient),
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
}

export function addReminder(
  queryClient: QueryClient,
  payback: Unplaced,
  groups: Array<SentToSplitwise>,
) {
  const all = read(queryClient);
  queryClient.setQueryData(KEY, [...all, { id: (all.at(-1)?.id ?? 0) + 1, payback, groups }]);
}

/** "Done": it is recorded. */
export function removeReminder(queryClient: QueryClient, id: number) {
  queryClient.setQueryData(
    KEY,
    read(queryClient).filter((r) => r.id !== id),
  );
}

/** The payback was undone: there is nothing to record any more. */
export function forgetReminders(queryClient: QueryClient, payment: TxKey) {
  queryClient.setQueryData(
    KEY,
    read(queryClient).filter((r) => txId(r.payback) !== txId(payment)),
  );
}
