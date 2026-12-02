import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { CategoryAvatar } from "@/components/category-avatar";
import { Icon } from "@/components/icons/icon";
import { CATEGORY_ICON_NAMES, ICON_LABELS, type IconName } from "@/components/icons/icon-nodes";
import {
  ALWAYS_SHOWN,
  CATEGORIES,
  CATEGORY_PALETTE,
  PALETTE_COLORS,
  categoryIconName,
  checkCategoryName,
  MAX_CATEGORY_NAME,
  pickedColor,
  type PaletteColor,
} from "@/lib/categories";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { GroupedList } from "@/components/ui/grouped-list";
import { Switch } from "@/components/ui/switch";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/lib/use-is-mobile";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type EditTarget =
  { kind: "new"; name: string } | { kind: "edit"; name: string; hidden: boolean };

const BUILT_IN = CATEGORIES as ReadonlyArray<string>;

/**
 * Add or edit a category: name, icon and colour, with a live preview. Deleting one of your own
 * asks where its transactions go and moves them there (move_category), so none is left on a
 * category that no longer exists. A new name moves everything the same way: that is a rename.
 */
export function CategoryEditor({
  target,
  categories,
  onClose,
}: {
  target: EditTarget;
  /** Every category in use (built-in and yours, hidden ones too), to refuse a taken name. */
  categories: ReadonlyArray<{ name: string; hidden: boolean }>;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const isNew = target.kind === "new";
  const original = target.name;
  const locked = !isNew && ALWAYS_SHOWN.includes(original);
  // Built-in ones are hidden instead of deleted; Transfer and Income always show.
  const canHide = !isNew && BUILT_IN.includes(original) && !locked;
  const [shown, setShown] = useState(isNew || !target.hidden);
  const wide = useMediaQuery("(min-width: 768px)");
  const [name, setName] = useState(original);
  const [icon, setIcon] = useState<string | null>(isNew ? null : categoryIconName(original));
  const [color, setColor] = useState<PaletteColor | null>(isNew ? null : pickedColor(original));
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const moveTargets = categories.filter((c) => !c.hidden && c.name !== original).map((c) => c.name);
  const [moveTo, setMoveTo] = useState(
    moveTargets.includes("Others") ? "Others" : (moveTargets[0] ?? ""),
  );

  const done = () => void queryClient.invalidateQueries();
  const save = useMutation({
    mutationFn: async (next: string) => {
      const look = { icon, color };
      if (isNew) {
        const { error } = await supabase.from("user_categories").insert({ name: next, ...look });
        if (error) throw new Error(error.message);
        return;
      }
      // The look goes on the current name first, so a rename carries it over.
      const { error } = await supabase
        .from("user_categories")
        .upsert({ name: original, hidden: !shown, ...look }, { onConflict: "user_id,name" });
      if (error) throw new Error(error.message);
      if (next !== original) {
        const moved = await supabase.rpc("move_category", { p_from: original, p_to: next });
        if (moved.error) throw new Error(moved.error.message);
      }
    },
    onSuccess: () => {
      done();
      toast.success(isNew ? "Category added" : "Category saved");
      onClose();
    },
    onError: (err: Error) => setError(err.message),
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("move_category", {
        p_from: original,
        p_to: moveTo,
      });
      if (error) throw new Error(error.message);
      return data ?? 0;
    },
    onSuccess: (moved) => {
      done();
      toast.success(`Deleted "${original}"`, {
        description:
          moved > 0
            ? `${moved} ${moved === 1 ? "transaction" : "transactions"} moved to ${moveTo}.`
            : undefined,
      });
      onClose();
    },
    onError: (err: Error) => setError(err.message),
  });
  const busy = save.isPending || remove.isPending;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    // Renaming onto another category merges the two: that is Delete, which says where things go.
    const others = categories.filter((c) => c.name !== original).map((c) => c.name);
    const { name: next, error: invalid } = checkCategoryName(name, others);
    if (invalid) return setError(invalid);
    setError(null);
    save.mutate(next);
  }

  const preview = name.trim() || "New category";
  // Phone: buttons stack full width, the main one on top.
  const Footer = wide ? DialogFooter : PhoneFooter;
  const deleteButton = !isNew && !BUILT_IN.includes(original) && (
    <Button
      variant="destructive"
      className="sm:mr-auto"
      disabled={busy}
      onClick={() => {
        setError(null);
        setDeleting(true);
      }}
    >
      Delete…
    </Button>
  );
  return (
    <Frame
      wide={wide}
      busy={busy}
      onClose={onClose}
      title={isNew ? "New category" : deleting ? `Delete "${original}"` : "Edit category"}
      description={
        deleting
          ? "Its transactions, rules, subscriptions and budgets move to the category you pick."
          : "Pick an icon and a colour so it reads at a glance everywhere."
      }
    >
      {deleting ? (
        <div className="space-y-4">
          <label className="block space-y-1.5 text-sm">
            <span className="text-muted-foreground">Move them to</span>
            <Select
              value={moveTo}
              onChange={(e) => setMoveTo(e.target.value)}
              className="w-full px-4"
            >
              {moveTargets.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </label>
          {error && (
            <p role="alert" className="text-sm text-negative">
              {error}
            </p>
          )}
          <Footer className="gap-2">
            <Button variant="quiet" disabled={busy} onClick={() => setDeleting(false)}>
              Back
            </Button>
            <Button disabled={busy || !moveTo} onClick={() => remove.mutate()}>
              {remove.isPending ? "Deleting…" : "Move and delete"}
            </Button>
          </Footer>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div className="flex items-center gap-3">
            <CategoryAvatar category={preview} size="lg" look={{ icon, color }} />
            <Input
              aria-label="Name"
              value={name}
              maxLength={MAX_CATEGORY_NAME}
              autoCapitalize="words"
              enterKeyHint="done"
              disabled={locked}
              onChange={(e) => setName(e.target.value)}
              className="flex-1 px-4"
            />
          </div>

          {/* Above the long icon grid, so it's in reach without scrolling on a phone. */}
          {canHide && (
            <GroupedList>
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 py-2.5">
                <span className="text-[0.9375rem] text-foreground">Show in pickers</span>
                <Switch checked={shown} onChange={(e) => setShown(e.target.checked)} />
              </label>
            </GroupedList>
          )}

          <fieldset>
            <legend className="mb-2 text-sm text-muted-foreground">Icon</legend>
            <div
              role="radiogroup"
              aria-label="Icon"
              className="grid grid-cols-6 gap-1.5 sm:grid-cols-8"
            >
              <Choice label="First letter" selected={icon === null} onSelect={() => setIcon(null)}>
                <span className="text-sm font-semibold">{preview.charAt(0).toUpperCase()}</span>
              </Choice>
              {CATEGORY_ICON_NAMES.map((n: IconName) => (
                <Choice
                  key={n}
                  label={ICON_LABELS[n]}
                  selected={icon === n}
                  onSelect={() => setIcon(n)}
                >
                  <Icon name={n} className="size-5" />
                </Choice>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-sm text-muted-foreground">Colour</legend>
            <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-1.5">
              <Choice
                label="Default colour"
                selected={color === null}
                onSelect={() => setColor(null)}
                round
              >
                <span className="size-5 rounded-full border border-dashed border-muted-foreground" />
              </Choice>
              {PALETTE_COLORS.map((c) => (
                <Choice key={c} label={c} selected={color === c} onSelect={() => setColor(c)} round>
                  <span
                    className="size-5 rounded-full"
                    style={{ backgroundColor: CATEGORY_PALETTE[c] }}
                  />
                </Choice>
              ))}
            </div>
          </fieldset>

          {error && (
            <p role="alert" className="text-sm text-negative">
              {error}
            </p>
          )}
          {wide ? (
            <DialogFooter className="gap-2">
              {deleteButton}
              <Button variant="quiet" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {save.isPending ? "Saving…" : isNew ? "Add" : "Save"}
              </Button>
            </DialogFooter>
          ) : (
            // The sheet's X and a swipe down cancel; Delete… goes last, away from Save. Pinned to
            // the sheet's bottom: the icon grid is a long scroll on a phone.
            <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 bg-background px-4 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
              <Button type="submit" disabled={busy}>
                {save.isPending ? "Saving…" : isNew ? "Add" : "Save"}
              </Button>
              {deleteButton}
            </div>
          )}
        </form>
      )}
    </Frame>
  );
}

function PhoneFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`flex flex-col-reverse pt-1 pb-[calc(1.5rem+env(safe-area-inset-bottom))] ${className ?? ""}`}
      {...props}
    />
  );
}

// On touch, focusing the name on open brings the keyboard up over the icon grid: focus the
// dialog itself instead, so the name only gets a keyboard when tapped.
function noKeyboardOnTouch(e: Event) {
  if (!window.matchMedia("(pointer: coarse)").matches) return;
  e.preventDefault();
  (e.currentTarget as HTMLElement | null)?.focus();
}

/** Desktop: a centred dialog. Phone: a sheet from the bottom, like Add an investment. */
function Frame({
  wide,
  busy,
  onClose,
  title,
  description,
  children,
}: {
  wide: boolean;
  busy: boolean;
  onClose: () => void;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const onOpenChange = (open: boolean) => !open && !busy && onClose();
  if (wide)
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent
          className="max-w-md"
          closeDisabled={busy}
          onOpenAutoFocus={noKeyboardOnTouch}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
        </DialogContent>
      </Dialog>
    );
  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        onOpenAutoFocus={noKeyboardOnTouch}
        closeDisabled={busy}
        className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-xl border-0 bg-background px-4 pt-2 pb-0 [&>button]:size-11"
      >
        <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-md bg-muted-foreground/40" />
        <SheetHeader className="mb-4 text-left">
          <SheetTitle className="text-xl">{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {children}
      </SheetContent>
    </Sheet>
  );
}

function Choice({
  label,
  selected,
  onSelect,
  round = false,
  children,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  round?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={label}
      onClick={onSelect}
      className={`flex items-center justify-center text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${round ? "size-11 rounded-full" : "aspect-square min-h-11 rounded-md"} ${selected ? "bg-accent ring-2 ring-foreground" : ""}`}
    >
      {children}
    </button>
  );
}
