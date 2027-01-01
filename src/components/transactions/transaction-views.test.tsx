import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render as rtlRender, screen, within } from "@testing-library/react";
import { queryWrapper } from "@/test/query-wrapper";
import userEvent from "@testing-library/user-event";
import { shareToRow } from "@/lib/transactions";
import {
  DayHeaderRow,
  TransactionCardView,
  TransactionRowView,
  type TransactionViewProps,
} from "./transaction-views";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: queryWrapper() });

const props = (): TransactionViewProps => ({
  tx: shareToRow({
    id: "s1",
    booking_date: "2026-10-04",
    category: "Dine Out",
    description: "Dinner",
    group_name: "Trip",
    currency: "EUR",
    amount: 12.5,
    amount_eur: 12.5,
  }),
  accountLabel: "—",
  onSelectCategory: vi.fn(),
  savingCategory: false,
  onSelectType: vi.fn(),
  savingType: false,
  selected: false,
  onToggleSelect: vi.fn(),
  onAnswerWorthIt: vi.fn(),
  savingSplit: false,
  onSaveSplit: vi.fn(),
  onRename: vi.fn(),
  savingRename: false,
});

// protects=a Splitwise share offers only name and category: the other editors and the bulk
// select/delete write to the transactions table, which a share is not part of;
// fails_when=a checkbox, type or split editor appears, or name/category cannot be changed
describe("Splitwise share rows allow only name and category edits", () => {
  it("table row lets you rename and recategorise, with no checkbox", async () => {
    const p = props();
    render(
      <table>
        <tbody>
          <TransactionRowView {...p} />
        </tbody>
      </table>,
    );
    expect(screen.getByTitle("Splitwise")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Rename Dinner" }));
    const input = await screen.findByRole("textbox");
    // A share is one row of its own: no "All like this / Only this one" choice.
    expect(screen.queryByRole("radio", { name: "Only this one" })).toBeNull();
    await userEvent.clear(input);
    await userEvent.type(input, "Pizza");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(p.onRename).toHaveBeenCalledWith("Pizza", false);

    await userEvent.click(screen.getByRole("button", { name: /Change category for/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Groceries" }));
    expect(p.onSelectCategory).toHaveBeenCalledWith("Groceries");
  });

  it("card opens a sheet with name and category only", async () => {
    render(
      <ul>
        <TransactionCardView {...props()} />
      </ul>,
    );
    expect(screen.getByTitle("Splitwise")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Dinner/ }));
    expect(await screen.findByRole("button", { name: "Rename Dinner" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Change category for/ })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText("Type")).toBeNull();
    expect(screen.queryByText("Split")).toBeNull();
  });

  // polish-4 #E: fails_when=opening the edit sheet leaves focus on the row behind the overlay
  it("card moves focus into the sheet when it opens", async () => {
    render(
      <ul>
        <TransactionCardView {...props()} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Dinner/ }));
    expect(await screen.findByRole("dialog")).toContainElement(
      document.activeElement as HTMLElement,
    );
  });
});

// protects=a bank row stays a single clean line on a phone and every editor sits behind a tap;
// fails_when=the editors render inline in the row again, or the tap no longer opens them
describe("Bank card rows", () => {
  const bankProps = (): TransactionViewProps => {
    const base = props();
    return {
      ...base,
      tx: {
        ...base.tx,
        entry_reference: "bank-1",
        creditor_name: "Uber",
        category: "Transports",
        currency: "USD",
        amount: 15,
        signed_amount_eur: -13.2,
      },
      accountLabel: "Revolut USD",
    };
  };

  it("shows the foreign amount with its symbol and the euro value, with no editors inline", () => {
    render(
      <ul>
        <TransactionCardView {...bankProps()} />
      </ul>,
    );
    expect(screen.getByText("Uber")).toBeInTheDocument();
    expect(screen.getByText(/−US\$15\.00/)).toBeInTheDocument();
    expect(screen.getByText(/≈ €13\.20/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByLabelText(/Change category/)).toBeNull();
  });

  it("opens the editors in a sheet when tapped", async () => {
    render(
      <ul>
        <TransactionCardView {...bankProps()} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Uber/ }));
    expect(await screen.findByLabelText(/Change category for Uber/)).toBeInTheDocument();
    // iOS view board (Revolut-style sheet): Select lives in the ⋯ menu, not in the list.
    expect(screen.queryByRole("checkbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("checkbox", { name: "Select" })).toBeInTheDocument();
  });

  // iOS view board: a Revolut-style header with the row's category icon, the amount and the day.
  // Audit A6: the sheet showed a letter while the row showed the category icon.
  // fails_when=the sheet header loses the row's category avatar
  it("opens on a header with the row's category icon, amount, and date with account", async () => {
    render(
      <ul>
        <TransactionCardView {...bankProps()} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Uber/ }));
    const dialog = await screen.findByRole("dialog");
    const tx = bankProps().tx;
    expect(dialog.querySelector(`[data-category="${tx.category ?? ""}"]`)).not.toBeNull();
    expect(within(dialog).getByText(/Revolut USD/)).toBeInTheDocument();
  });

  // Audit A3: four value styles in one list (coloured chip, outlined chip, dashed chip, plain
  // text) and ⋯ on the left where iOS puts Cancel.
  // fails_when=a sheet value drops the shared muted-text-and-chevron look, or ⋯ leaves the right
  it("shows every sheet value one way, with ⋯ beside the close button", async () => {
    render(
      <ul>
        <TransactionCardView {...bankProps()} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Uber/ }));
    const dialog = await screen.findByRole("dialog");
    for (const name of [/Rename/, /Change category/, /Change type/, /Split Uber/]) {
      const trigger = within(dialog).getByRole("button", { name });
      expect(
        trigger.querySelector(".text-muted-foreground > svg.lucide-chevron-right"),
      ).not.toBeNull();
    }
    expect(within(dialog).getByRole("button", { name: /Split Uber/ })).toHaveTextContent("Add");
    expect(within(dialog).getByRole("button", { name: "More actions" })).toHaveClass("right-12");
  });

  // protects=renaming one bank charge without renaming the others; fails_when=the sheet's rename has no "Only this one"
  it("renames only this one from the sheet when picked", async () => {
    const p = bankProps();
    render(
      <ul>
        <TransactionCardView {...p} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Uber/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Rename Uber" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Only this one" }));
    const input = screen.getByRole("textbox", { name: "Name" });
    await userEvent.clear(input);
    await userEvent.type(input, "Uber Eats");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(p.onRename).toHaveBeenCalledWith("Uber Eats", true);
  });

  // protects=on a phone the sheet covers the toast, so Make a rule must be in the sheet itself
  it("offers Make a rule in the sheet, next to the category", async () => {
    const onClick = vi.fn();
    render(
      <ul>
        <TransactionCardView {...bankProps()} makeRule={{ label: "Make a rule", onClick }} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Uber/ }));
    await userEvent.click(await screen.findByRole("button", { name: /Make a rule/ }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

// protects=only transactions added by hand get an amount editor: bank amounts are the bank's
describe("amount editing", () => {
  const bankRow = (): TransactionViewProps => ({
    ...props(),
    tx: { ...props().tx, account_uid: "acc", entry_reference: "manual-1", amount: 45.5 },
  });

  it("shows Change amount in the sheet for a manual row", async () => {
    render(<TransactionCardView {...bankRow()} onSaveAmount={vi.fn()} savingAmount={false} />);
    await userEvent.click(screen.getAllByRole("button")[0]!);
    expect(await screen.findByRole("button", { name: "Change amount" })).toBeTruthy();
  });

  it("has no amount editor for a bank row", async () => {
    render(<TransactionCardView {...bankRow()} />);
    await userEvent.click(screen.getAllByRole("button")[0]!);
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Change amount" })).toBeNull();
  });
});

describe("polish-5 #14 long descriptions on desktop", () => {
  // jsdom has no layout: check the table-cell trick itself. A w-full cell with max-w-0 takes the
  // space left and lets the name truncate, instead of widening the table past the Amount column.
  it("lets the merchant cell shrink so the name truncates", () => {
    render(
      <table>
        <tbody>
          <TransactionRowView {...props()} />
        </tbody>
      </table>,
    );
    const cell = screen.getByRole("button", { name: "Rename Dinner" }).closest("td");
    expect(cell).toHaveClass("w-full", "max-w-0");
  });
});

// protects=a click anywhere on a desktop row opens the edit sheet, Enter on the focused row too,
// while the checkbox and inline controls keep their own job; fails_when=a plain cell click or Enter
// does nothing, or the checkbox/rename click also opens the sheet
describe("Desktop row opens on any click", () => {
  const setup = () => {
    const onOpenChange = vi.fn();
    const p: TransactionViewProps = {
      ...props(),
      tx: { ...props().tx, account_uid: "acc", entry_reference: "bank-1" },
      onOpenChange,
    };
    render(
      <table>
        <tbody>
          <TransactionRowView {...p} />
        </tbody>
      </table>,
    );
    return { onOpenChange, p };
  };
  it("opens from the amount cell", async () => {
    const { onOpenChange } = setup();
    await userEvent.click(screen.getByRole("row").querySelectorAll("td")[2]!);
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });
  it("opens on Enter when the row is focused", async () => {
    const { onOpenChange } = setup();
    screen.getByRole("row").focus();
    await userEvent.keyboard("{Enter}");
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });
  it("checkbox selects without opening", async () => {
    const { onOpenChange, p } = setup();
    await userEvent.click(screen.getByRole("checkbox"));
    expect(p.onToggleSelect).toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
  it("rename button does not open the edit sheet", async () => {
    const { onOpenChange } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Rename Dinner" }));
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

// protects=the table drops the account badge when every row is from one account, and an open
// "worth it?" is a one-line hint (answered in the sheet), so rows keep one height;
// fails_when=the badge shows with one account, hides with several, or Yes/No buttons are inline
describe("Table row noise", () => {
  const bank = (over: Partial<TransactionViewProps> = {}): TransactionViewProps => {
    const base = props();
    return {
      ...base,
      tx: {
        ...base.tx,
        entry_reference: "bank-2",
        account_uid: "acc-1",
        creditor_name: "Zalando",
        category: "Shopping",
        amount: 40,
        signed_amount_eur: -40,
        credit_debit_indicator: "DBIT",
        created_at: "2020-01-01T00:00:00Z",
      },
      accountLabel: "Revolut EUR",
      ...over,
    };
  };
  const renderRow = (p: TransactionViewProps) =>
    render(
      <table>
        <tbody>
          <TransactionRowView {...p} />
        </tbody>
      </table>,
    );

  it("shows the account badge with several accounts", () => {
    renderRow(bank({ showAccount: true }));
    expect(screen.getByTitle("Revolut EUR")).toBeInTheDocument();
  });

  it("hides the account badge with one account", () => {
    renderRow(bank({ showAccount: false }));
    expect(screen.queryByTitle("Revolut EUR")).toBeNull();
  });

  it("puts an open worth-it question on the second line, with no inline buttons", () => {
    renderRow(bank());
    expect(screen.getByText("Worth it?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yes" })).toBeNull();
  });

  // iOS view board: an answer is counted on Spending's recap; the list stays clean.
  it("drops a recorded answer from the second line", () => {
    const p = bank();
    renderRow({ ...p, tx: { ...p.tx, worth_it: "no" } });
    expect(screen.queryByText(/worth it/i)).toBeNull();
  });

  // Audit A4: bold "Worth it?" read as a button, and showed on pending rows that can't answer.
  // fails_when=the hint is plain bold text again, or shows on a pending row
  it("marks an open question with a small badge, never on a pending row", () => {
    const p = bank();
    const { unmount } = renderRow(p);
    expect(screen.getByText("Worth it?")).toHaveClass("rounded-full", "text-ember-text");
    unmount();
    renderRow({ ...p, tx: { ...p.tx, pending: true } });
    expect(screen.queryByText("Worth it?")).toBeNull();
  });

  // Audit A5: "One-time" on every desktop row was noise; only a subscription is worth saying.
  // fails_when=the default type shows again, or Subscription stops showing (desktop or phone)
  it("names the type only when it's a subscription, on desktop and phone", () => {
    const p = bank();
    const { unmount } = renderRow({ ...p, tx: { ...p.tx, transaction_type: "One-time" } });
    expect(screen.queryByText(/One-time/)).toBeNull();
    unmount();
    const sub = { ...p, tx: { ...p.tx, transaction_type: "Subscription" } };
    const second = renderRow(sub);
    expect(screen.getByText(/Shopping · Subscription/)).toBeInTheDocument();
    second.unmount();
    render(<TransactionCardView {...sub} />);
    expect(screen.getByText(/Shopping · Subscription/)).toBeInTheDocument();
  });

  it("card shows the open question but not a recorded answer", () => {
    const p = bank();
    const { unmount } = render(<TransactionCardView {...p} />);
    expect(screen.getByText("Worth it?")).toBeInTheDocument();
    unmount();
    render(<TransactionCardView {...p} tx={{ ...p.tx, worth_it: "yes" }} />);
    expect(screen.getByText("Shopping")).toBeInTheDocument();
    expect(screen.queryByText(/worth it/i)).toBeNull();
  });

  // iOS view board: opening an unanswered purchase asks first, inside the sheet.
  it("opens the sheet on the worth-it question when it is unanswered", async () => {
    const p = bank();
    render(<TransactionCardView {...p} />);
    await userEvent.click(screen.getByRole("button", { name: /Zalando/ }));
    const ask = await screen.findByRole("group", { name: "Worth it?" });
    await userEvent.click(within(ask).getByRole("button", { name: /Yes/ }));
    expect(p.onAnswerWorthIt).toHaveBeenCalledWith("yes");
  });

  it("asks nothing up top once answered", async () => {
    const p = bank();
    render(<TransactionCardView {...p} tx={{ ...p.tx, worth_it: "yes" }} />);
    await userEvent.click(screen.getByRole("button", { name: /Zalando/ }));
    await screen.findByRole("dialog");
    expect(screen.queryByRole("group", { name: "Worth it?" })).toBeNull();
  });

  // iOS view board: card-processor prefixes and reference codes are trimmed for display.
  it("shows a cleaned merchant name", () => {
    const p = bank();
    render(<TransactionCardView {...p} tx={{ ...p.tx, creditor_name: "Sq *veniero's" }} />);
    expect(screen.getByText("Veniero's")).toBeInTheDocument();
  });
});

// protects=a bank row's sheet has note and tags editors and the row shows its tags and note;
// a Splitwise share has neither; fails_when=the editors vanish or appear on a share
describe("notes and tags", () => {
  const bankRow = (): TransactionViewProps => ({
    ...props(),
    tx: {
      ...props().tx,
      account_uid: "acc",
      entry_reference: "bank-2",
      creditor_name: "Hotel",
      note: "Paid for two",
      tags: ["trip"],
    },
    onSaveNote: vi.fn(),
    onSaveTags: vi.fn(),
    tagSuggestions: ["work"],
  });

  it("card shows the tags and opens note and tag editors", async () => {
    const p = bankRow();
    render(
      <ul>
        <TransactionCardView {...p} />
      </ul>,
    );
    expect(screen.getByText(/#trip/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Hotel/ }));
    expect(await screen.findByLabelText("Note")).toHaveValue("Paid for two");
    await userEvent.type(screen.getByRole("combobox", { name: "Tags" }), "work{Enter}");
    expect(p.onSaveTags).toHaveBeenCalledWith(["trip", "work"]);
  });

  // fails_when=a search that matches a note shows a phone card with no visible reason
  it("card shows the note too", () => {
    render(
      <ul>
        <TransactionCardView {...bankRow()} />
      </ul>,
    );
    expect(screen.getByText("Paid for two")).toBeInTheDocument();
  });

  // polish-4 #8: fails_when=a note cut short on a phone card can't be read in full by hovering
  it("card puts the whole note in its title, like the table row", () => {
    render(
      <ul>
        <TransactionCardView {...bankRow()} />
      </ul>,
    );
    expect(screen.getByText("Paid for two")).toHaveAttribute("title", "Paid for two");
  });

  // polish-3 #9: fails_when=the visible Note / Tags headings aren't the fields' labels
  it("labels the note and tag fields with their headings", async () => {
    render(
      <ul>
        <TransactionCardView {...bankRow()} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Hotel/ }));
    const note = await screen.findByLabelText("Note");
    expect(screen.getByText("Note", { selector: "label" })).toHaveAttribute("for", note.id);
    expect(screen.getByText("Tags", { selector: "label" })).toHaveAttribute(
      "for",
      screen.getByRole("combobox", { name: "Tags" }).id,
    );
    // polish-4 #10: fails_when=an aria-label hides the visible heading, so "click Tags" by voice
    // finds nothing
    expect(screen.getByRole("combobox", { name: "Tags" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Note" })).toBe(note);
  });

  it("table row shows the note under the name", () => {
    render(
      <table>
        <tbody>
          <TransactionRowView {...bankRow()} />
        </tbody>
      </table>,
    );
    expect(screen.getByText("Paid for two")).toBeInTheDocument();
    expect(screen.getByText(/#trip/)).toBeInTheDocument();
  });

  it("a Splitwise share gets no note or tag editor", async () => {
    render(
      <ul>
        <TransactionCardView {...props()} onSaveNote={vi.fn()} onSaveTags={vi.fn()} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Dinner/ }));
    await screen.findByRole("dialog");
    expect(screen.queryByLabelText("Note")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

const bankProps = (over: Partial<TransactionViewProps["tx"]> = {}): TransactionViewProps => ({
  ...props(),
  tx: {
    entry_reference: "b1",
    account_uid: "a1",
    booking_date: "2026-10-04",
    category: "Groceries",
    transaction_type: "One-time",
    creditor_name: "Market",
    currency: "EUR",
    amount: 59.08,
    signed_amount_eur: -59.08,
    credit_debit_indicator: "DBIT",
    created_at: null,
    worth_it: null,
    personal_amount: null,
    owed_by: null,
    flow_type: "spend",
    refund_of: null,
    note: null,
    tags: [],
    ...over,
  },
});

const inTable = (p: TransactionViewProps) =>
  render(
    <table>
      <tbody>
        <TransactionRowView {...p} />
      </tbody>
    </table>,
  );

// Polish 4 #8: at 768px, with the sidebar open, 16px paddings left merchant names ~6 characters.
// fails_when=the merchant or amount cell keeps 16px side padding below lg
describe("Table row at tablet width", () => {
  it("uses tight side padding below lg so the merchant name has room", () => {
    inTable(bankProps());
    const cells = screen.getAllByRole("cell").slice(1, 3);
    for (const cell of cells) expect(cell).toHaveClass("px-2", "lg:px-4");
  });
});

// protects=a split charge shows my share as the big number; fails_when=the row leads with the whole charge
describe("Split charge amount", () => {
  it("shows my share large and the whole charge under it", () => {
    inTable(bankProps({ personal_amount: 29.54 }));
    expect(screen.getByText("−€29.54")).toBeInTheDocument();
    expect(screen.getByText("of €59.08")).toBeInTheDocument();
    expect(screen.queryByText("−€59.08")).toBeNull();
  });

  // Marco's review: the section already says it's for others, so show just the owed amount.
  it("shows a charge paid entirely for others as just the owed amount", () => {
    inTable(bankProps({ personal_amount: 0 }));
    expect(screen.getByText("−€59.08")).toBeInTheDocument();
    expect(screen.queryByText("€0.00")).toBeNull();
    expect(screen.queryByText(/^of /)).toBeNull();
  });

  // Re-audit gap on polish 1 #7: the row note's owed amount.
  it("notes what others owe on a split row", () => {
    inTable(bankProps({ amount: 20, signed_amount_eur: -20, personal_amount: 8 }));
    expect(screen.getByText(/split, owed €12\.00/)).toBeInTheDocument();
  });

  // fails_when=a debt already paid in part is taken off money in, which nobody owes me
  it("keeps the not-mine part of money in whole", () => {
    inTable({
      ...bankProps({ amount: 20, credit_debit_indicator: "CRDT", personal_amount: 8 }),
      paidBack: 5,
    });
    expect(screen.getByText(/split, not mine €12\.00/)).toBeInTheDocument();
  });

  // Polish 4 #7: the sheet showed −€18.00 with nothing saying others owe all of it.
  // fails_when=the sheet header of a paid-for-others row has no "not counted" line
  it("says in the sheet that a charge paid for others isn't counted", async () => {
    render(
      <ul>
        <TransactionCardView {...bankProps({ personal_amount: 0 })} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Market/ }));
    expect(await screen.findByText("Paid for others · not counted")).toBeInTheDocument();
  });

  it("adds no such line to a charge that is mine", async () => {
    render(
      <ul>
        <TransactionCardView {...bankProps({ personal_amount: 20 })} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: /Market/ }));
    await screen.findByRole("dialog");
    expect(screen.queryByText(/not counted/)).toBeNull();
  });

  // Polish 5 #3: phone cards had no split note, so money in with a 0 share read as all mine.
  // fails_when=the phone card leaves out what others owe or what isn't mine
  it("notes the split on phone cards too, for money out and money in", () => {
    const { unmount } = render(
      <ul>
        <TransactionCardView
          {...bankProps({ amount: 20, signed_amount_eur: -20, personal_amount: 8 })}
        />
      </ul>,
    );
    expect(screen.getByText(/split, owed €12\.00/)).toBeInTheDocument();
    unmount();
    render(
      <ul>
        <TransactionCardView
          {...bankProps({
            credit_debit_indicator: "CRDT",
            amount: 20,
            signed_amount_eur: 20,
            personal_amount: 0,
          })}
        />
      </ul>,
    );
    expect(screen.getByText(/split, not mine €20\.00/)).toBeInTheDocument();
  });

  // Polish 4 #5: money in can't be owed to me. fails_when=the row note says "owed" on money in
  it("notes 'not mine', not 'owed', on split money in", () => {
    inTable(
      bankProps({
        credit_debit_indicator: "CRDT",
        amount: 20,
        signed_amount_eur: 20,
        personal_amount: 0,
      }),
    );
    expect(screen.getByText(/split, not mine €20\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/owed/)).toBeNull();
  });

  // Polish 3 #6: money in with a 0 share showed "+€0.00 of €20.00".
  it("shows money in with a 0 share as the whole amount", () => {
    inTable(
      bankProps({
        credit_debit_indicator: "CRDT",
        amount: 20,
        signed_amount_eur: 20,
        personal_amount: 0,
      }),
    );
    expect(screen.getByText("+€20.00")).toBeInTheDocument();
    expect(screen.queryByText(/^of /)).toBeNull();
  });

  // Polish 5 #9: no euro value to scale (none from the bank, or a 0 amount) shows no ≈ line.
  // fails_when=the ≈ line shows €0.00 or NaN
  it("shows no euro line when there is no euro value or the amount is 0", () => {
    const { unmount } = inTable(
      bankProps({ currency: "USD", amount: 20, signed_amount_eur: null, personal_amount: 8 }),
    );
    expect(screen.queryByText(/≈/)).toBeNull();
    unmount();
    inTable(bankProps({ currency: "USD", amount: 0, signed_amount_eur: 0 }));
    expect(screen.queryByText(/≈/)).toBeNull();
  });

  it("scales the euro line to my share", () => {
    inTable(
      bankProps({ currency: "USD", amount: 20, signed_amount_eur: -18, personal_amount: 10 }),
    );
    expect(screen.getByText("≈ €9.00")).toBeInTheDocument();
  });

  it("shows an unsplit charge as before, with no 'of' line", () => {
    inTable(bankProps());
    expect(screen.getByText("−€59.08")).toBeInTheDocument();
    expect(screen.queryByText(/^of /)).toBeNull();
  });

  it("converts only my share to euros for a foreign charge", () => {
    inTable(
      bankProps({ currency: "USD", amount: 100, signed_amount_eur: -90, personal_amount: 50 }),
    );
    expect(screen.getByText("≈ €45.00")).toBeInTheDocument();
  });
});

// protects=desktop day headings span the whole row and read like the phone's;
// fails_when=the heading leaves cells empty beside it or shows a raw ISO date
describe("Desktop day heading row", () => {
  it("spans every column and names the day", () => {
    render(
      <table>
        <tbody>
          <DayHeaderRow day={null} colSpan={4} />
        </tbody>
      </table>,
    );
    const th = screen.getByRole("columnheader", { name: "No date" });
    expect(th).toHaveAttribute("colspan", "4");
    expect(th).toHaveAttribute("scope", "colgroup");
  });
});

// Native feel batches 2+3 (Marco's Revolut recording): a phone row swipes left to Split / Category,
// and a long press opens the same actions as a menu. fails_when=a swipe or long press does nothing,
// opens the row by accident, starts from the iOS back-gesture edge, or offers Split on a share
describe("Row swipe and long press", () => {
  const bank = (): TransactionViewProps => {
    const base = props();
    return {
      ...base,
      tx: { ...base.tx, entry_reference: "bank-9", creditor_name: "Uber", signed_amount_eur: -13 },
      accountLabel: "Revolut",
    };
  };
  const pt = (x: number, y = 100) => {
    const p = { clientX: x, clientY: y };
    return { touches: [p], changedTouches: [p] };
  };
  // The click a browser may send after the touch is fired too: the gesture must swallow it.
  const swipe = (el: HTMLElement, from: number, to: number, thenClick = true) => {
    fireEvent.touchStart(el, pt(from));
    fireEvent.touchMove(el, pt((from + to) / 2));
    fireEvent.touchMove(el, pt(to));
    fireEvent.touchEnd(el, { touches: [], changedTouches: [{ clientX: to, clientY: 100 }] });
    if (thenClick) fireEvent.click(el);
  };
  const face = () => screen.getByRole("button", { name: /Uber/ });

  it("swipes left to show Split and Category without opening the row", () => {
    render(
      <ul>
        <TransactionCardView {...bank()} />
      </ul>,
    );
    expect(screen.queryByRole("button", { name: "Split" })).toBeNull();
    swipe(face(), 300, 150);
    expect(screen.getByRole("button", { name: "Split" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Category" })).toBeInTheDocument();
    expect(face().style.transform).toBe("translateX(-144px)");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("leaves a swipe from the left screen edge to the system back gesture", () => {
    render(
      <ul>
        <TransactionCardView {...bank()} />
      </ul>,
    );
    swipe(face(), 10, 200, false);
    swipe(face(), 12, -100, false);
    expect(screen.queryByRole("button", { name: "Split" })).toBeNull();
  });

  it("opens the sheet straight on the split editor from the swipe action", async () => {
    render(
      <ul>
        <TransactionCardView {...bank()} />
      </ul>,
    );
    swipe(face(), 300, 150);
    await userEvent.click(screen.getByRole("button", { name: "Split" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(await screen.findByLabelText("Your part", {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it("opens a menu on a long press, and its Category opens the category picker", async () => {
    vi.useFakeTimers();
    render(
      <ul>
        <TransactionCardView {...bank()} />
      </ul>,
    );
    fireEvent.touchStart(face(), pt(200));
    act(() => vi.advanceTimersByTime(500));
    vi.useRealTimers();
    const menu = screen.getByRole("menu", { name: "Actions for Uber" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((b) => b.textContent),
    ).toEqual(["Split", "Category", "Details"]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Category" }));
    expect(screen.queryByRole("menu")).toBeNull();
    // The category list (with every category) opens over the sheet.
    expect(
      await screen.findByRole("button", { name: "Groceries" }, { timeout: 2000 }),
    ).toBeInTheDocument();
  });

  it("a finger that moves before the press time scrolls instead of opening the menu", () => {
    vi.useFakeTimers();
    render(
      <ul>
        <TransactionCardView {...bank()} />
      </ul>,
    );
    fireEvent.touchStart(face(), pt(200, 100));
    fireEvent.touchMove(face(), pt(200, 140));
    act(() => vi.advanceTimersByTime(500));
    vi.useRealTimers();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("offers only Category on a Splitwise share", () => {
    render(
      <ul>
        <TransactionCardView {...props()} />
      </ul>,
    );
    swipe(screen.getByRole("button", { name: /Dinner/ }), 300, 150);
    expect(screen.queryByRole("button", { name: "Split" })).toBeNull();
    expect(screen.getByRole("button", { name: "Category" })).toBeInTheDocument();
  });
});

// Pending card payments (shown before the bank books them): the next sync replaces the row with
// the booked one, so an edit made now would be lost. fails_when=a pending row looks booked, or
// offers an editor, a swipe action or the bulk checkbox
describe("Pending rows", () => {
  const pending = (): TransactionViewProps => {
    const base = props();
    return {
      ...base,
      tx: {
        ...base.tx,
        entry_reference: "p:abc",
        creditor_name: "Chipotle",
        signed_amount_eur: -11,
        pending: true,
      },
      accountLabel: "Revolut",
    };
  };
  const pt = (x: number) => ({
    touches: [{ clientX: x, clientY: 100 }],
    changedTouches: [{ clientX: x, clientY: 100 }],
  });

  it("phone row says Pending, swipes to nothing, and its sheet has no editors", async () => {
    render(
      <ul>
        <TransactionCardView {...pending()} />
      </ul>,
    );
    const face = screen.getByRole("button", { name: /Chipotle/ });
    expect(within(face).getByText(/Pending/)).toBeInTheDocument();
    fireEvent.touchStart(face, pt(300));
    fireEvent.touchMove(face, pt(200));
    fireEvent.touchMove(face, pt(100));
    fireEvent.touchEnd(face, { touches: [], changedTouches: [{ clientX: 100, clientY: 100 }] });
    expect(screen.queryByRole("button", { name: "Split" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Category" })).toBeNull();

    await userEvent.click(face);
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText(/hasn't confirmed this payment yet/)).toBeInTheDocument();
    expect(
      within(sheet).queryByRole("button", { name: /Rename|Change category|Split/ }),
    ).toBeNull();
    expect(within(sheet).queryByRole("button", { name: "More actions" })).toBeNull();
  });

  it("table row says Pending, with no checkbox, category picker or editor", () => {
    render(
      <table>
        <tbody>
          <TransactionRowView {...pending()} />
        </tbody>
      </table>,
    );
    expect(screen.getByText(/Pending/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Rename|Edit|category/i })).toBeNull();
  });
});

// protects=a charge of a stream the detector isn't sure about asks "Is this a subscription?" in
// its sheet (one card at a time, before worth-it), and the row hints it; fails_when=the card is
// missing, Yes/No don't answer, No can't be undone, or worth-it and the subscription card stack
describe("Is this a subscription?", () => {
  const ask = () => ({ onAnswer: vi.fn(), onUndo: vi.fn(), saving: false });
  const bank = (over: Partial<TransactionViewProps> = {}): TransactionViewProps => {
    const base = props();
    return {
      ...base,
      tx: {
        ...base.tx,
        entry_reference: "bank-3",
        account_uid: "acc-1",
        creditor_name: "Yoga Studio",
        // Shopping: worth-it would be asked too, so the tests show which one leads.
        category: "Shopping",
        amount: 39,
        signed_amount_eur: -39,
        credit_debit_indicator: "DBIT",
        created_at: "2020-01-01T00:00:00Z",
      },
      accountLabel: "Revolut EUR",
      ...over,
    };
  };
  const open = async () => {
    await userEvent.click(screen.getByRole("button", { name: /Yoga Studio/ }));
    return screen.findByRole("group", { name: "Is this a subscription?" });
  };

  it("hints the question on the row instead of worth-it", () => {
    render(<TransactionCardView {...bank({ askSubscription: ask() })} />);
    expect(screen.getByText("Subscription?")).toBeInTheDocument();
    expect(screen.queryByText("Worth it?")).toBeNull();
  });

  it("leads the sheet and keeps worth-it out until answered", async () => {
    render(<TransactionCardView {...bank({ askSubscription: ask() })} />);
    await open();
    expect(screen.queryByRole("group", { name: "Worth it?" })).toBeNull();
  });

  it("Yes answers yes and says it was added", async () => {
    const a = ask();
    render(<TransactionCardView {...bank({ askSubscription: a })} />);
    const card = await open();
    await userEvent.click(within(card).getByRole("button", { name: "Yes" }));
    expect(a.onAnswer).toHaveBeenCalledWith(true);
    expect(screen.getByRole("status")).toHaveTextContent("Added to Subscriptions");
    expect(screen.queryByRole("group", { name: "Is this a subscription?" })).toBeNull();
  });

  it("No answers no and can be undone in the sheet", async () => {
    const a = ask();
    render(<TransactionCardView {...bank({ askSubscription: a })} />);
    const card = await open();
    await userEvent.click(within(card).getByRole("button", { name: "No" }));
    expect(a.onAnswer).toHaveBeenCalledWith(false);
    expect(screen.getByRole("status")).toHaveTextContent("Marked as not a subscription");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(a.onUndo).toHaveBeenCalledOnce();
    expect(screen.getByRole("group", { name: "Is this a subscription?" })).toBeInTheDocument();
  });

  it("disables the answers while saving", async () => {
    render(<TransactionCardView {...bank({ askSubscription: { ...ask(), saving: true } })} />);
    const card = await open();
    expect(within(card).getByRole("button", { name: "Yes" })).toBeDisabled();
    expect(within(card).getByRole("button", { name: "No" })).toBeDisabled();
  });

  it("asks nothing without an unsure stream, so worth-it leads", async () => {
    render(<TransactionCardView {...bank()} />);
    await userEvent.click(screen.getByRole("button", { name: /Yoga Studio/ }));
    expect(await screen.findByRole("group", { name: "Worth it?" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Is this a subscription?" })).toBeNull();
  });
});
