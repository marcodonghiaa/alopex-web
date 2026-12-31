// Mirrors payer_name_of and payer_key in the database: the bank's payer, compared without case,
// accents, spacing or punctuation.
export const payerNameOf = (t: {
  debtor_name?: string | null;
  creditor_name?: string | null;
}): string | null => t.debtor_name?.trim() || t.creditor_name?.trim() || null;
const FOLD: Record<string, string> = {
  ł: "l",
  ø: "o",
  đ: "d",
  ħ: "h",
  ı: "i",
  ß: "ss",
  æ: "ae",
  œ: "oe",
};
export const payerKey = (name: string | null): string | null =>
  (name ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[łøđħıßæœ]/gu, (ch) => FOLD[ch] ?? ch)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    // Characters, not UTF-16 units, like left() in the database.
    .match(/^[\s\S]{0,200}/u)?.[0]
    .trim() || null;
