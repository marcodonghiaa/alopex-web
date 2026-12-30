/** One way to write an IBAN, so the same account always compares equal. */
export function plainIban(iban: string): string {
  return iban.replace(/\s/g, "").toUpperCase();
}

export function maskIban(iban: string): string {
  return iban.length > 4 ? `•••• ${iban.slice(-4)}` : "••••";
}
