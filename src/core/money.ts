const pounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

/** 2200 becomes "£22" and 2250 becomes "£22.50". */
export function formatPence(pence: number): string {
  if (!Number.isSafeInteger(pence)) throw new RangeError("Money must be a whole number of pence");
  return pounds.format(pence / 100).replace(/\.00$/, "");
}
