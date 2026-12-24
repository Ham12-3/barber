const pounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

/** 2200 becomes "£22" and 2250 becomes "£22.50". */
export function formatPence(pence: number): string {
  if (!Number.isSafeInteger(pence)) throw new RangeError("Money must be a whole number of pence");
  return pounds.format(pence / 100).replace(/\.00$/, "");
}

/** "22", "22.5" and "£22.50" become pence. Anything else gives null. */
export function parsePounds(text: string): number | null {
  const match = /^£?\s*(\d{1,5})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** 2250 becomes "22.50", ready to edit in a form. */
export const poundsInput = (pence: number) => (pence / 100).toFixed(2);

/** Millionths of a dollar or pound, rounded up to a whole cent or penny. */
export const formatMicros = (micros: number, currency: "USD" | "GBP") =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency, currencyDisplay: "narrowSymbol" })
    .format(Math.ceil(micros / 10_000) / 100);
