/**
 * Rupee amounts the way people in India actually write them:
 * "₹1,50,000", "12 lakh", "4.5 L", "1.2 Cr", "85k".
 */

export class AmountParseError extends Error {
  override name = "AmountParseError";
}

const UNIT_MULTIPLIERS: Record<string, number> = {
  k: 1_000,
  thousand: 1_000,
  million: 1_000_000,
  millions: 1_000_000,
  l: 100_000,
  lac: 100_000,
  lacs: 100_000,
  lakh: 100_000,
  lakhs: 100_000,
  cr: 10_000_000,
  crore: 10_000_000,
  crores: 10_000_000,
};

const UNIT_PATTERN = "crores?|cr|lakhs?|lacs?|millions?|thousand|l|k";

/**
 * v1 parser, kept on purpose. It strips the rupee sign and commas and hands the
 * rest to parseFloat, so "12 lakh" becomes 12 and "4.5 L" becomes 4.5. It never
 * throws and never returns NaN for those inputs, which is why nothing flagged it.
 */
export function parseAmountNaive(text: string): number {
  const value = parseFloat(text.replace(/[₹,]/g, "").trim());
  return Number.isNaN(value) ? 0 : value;
}

/** Commas in Indian grouping (12,34,567) or international grouping (1,234,567). */
const VALID_GROUPING = /^(?:\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)$/;

/** What may follow an amount without changing it: "/-", "only", "per plate". */
const HARMLESS_SUFFIX = /^(?:\/-)?\s*(?:only|per plate|\/\s*plate)?\.?$/;

/**
 * v2 parser: understands Indian digit grouping and lakh / crore / k units. Returns
 * whole rupees, and throws when any part of the text was not understood.
 */
export function parseAmountINR(text: string): number {
  const withoutCurrency = text
    .toLowerCase()
    .replace(/₹|rs\.?|inr/g, " ")
    .trim();
  const grouped = /^[\d,]+/.exec(withoutCurrency)?.[0] ?? "";
  if (grouped.includes(",") && !VALID_GROUPING.test(grouped)) {
    // "1,2,3" is not a way anyone writes 123. Dropping the commas would read it as a number nobody wrote.
    throw new AmountParseError(`Cannot read the digit grouping in "${text}"`);
  }
  const cleaned = withoutCurrency.replace(/,/g, "");
  const match = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})?\\b`).exec(cleaned);
  if (!match || match[1] === undefined) {
    throw new AmountParseError(`Cannot read "${text}" as a rupee amount`);
  }
  if (!HARMLESS_SUFFIX.test(cleaned.slice(match[0].length).trim())) {
    // "12-13 lakh" or "1 lakh 50 thousand": reading only the first number would be quietly wrong.
    throw new AmountParseError(`Cannot read all of "${text}" as one rupee amount`);
  }
  const multiplier = match[2] ? UNIT_MULTIPLIERS[match[2]] : 1;
  if (multiplier === undefined) {
    throw new AmountParseError(`Unknown unit in "${text}"`);
  }
  const rupees = Math.round(Number(match[1]) * multiplier);
  if (!Number.isSafeInteger(rupees)) throw new AmountParseError(`"${text}" is too large to be a rupee amount`);
  return rupees;
}

/** 3140000 -> "₹31,40,000" (Indian grouping: last three digits, then pairs). */
export function formatINR(rupees: number): string {
  const rounded = Math.round(rupees);
  const sign = rounded < 0 ? "-" : "";
  // String(1e21) is "1e+21"; grouping its characters would print nonsense. Intl knows Indian grouping for any size.
  if (!Number.isSafeInteger(rounded)) return `${sign}₹${Math.abs(rounded).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  const digits = String(Math.abs(rounded));
  if (digits.length <= 3) return `${sign}₹${digits}`;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${sign}₹${rest},${lastThree}`;
}

/**
 * Pulls every number out of free text, expanding units, so "₹31.4 lakh" yields
 * 3140000 and "148 guests" yields 148. Used by the answer checker, not the agent.
 */
export function extractNumbers(text: string): number[] {
  const pattern = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s*(${UNIT_PATTERN})\\b)?`, "gi");
  const numbers: number[] = [];
  for (const match of text.matchAll(pattern)) {
    const raw = match[1];
    if (raw === undefined) continue;
    const base = Number(raw.replace(/,/g, ""));
    if (!Number.isFinite(base)) continue;
    const unit = match[2]?.toLowerCase();
    const multiplier = unit ? (UNIT_MULTIPLIERS[unit] ?? 1) : 1;
    numbers.push(base * multiplier);
  }
  return numbers;
}
