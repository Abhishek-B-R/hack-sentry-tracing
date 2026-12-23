import type { Dataset, LedgerEntry, Venue } from "../data.ts";
import { AmountParseError, formatINR, parseAmountINR, parseAmountNaive } from "../money.ts";
import { evaluateExpression } from "./calculate.ts";
import { parseFlexibleDate, toIsoDate, toSheetDate } from "./dates.ts";
import { ToolError } from "./types.ts";
import type { ToolDefinition } from "./types.ts";

const VENDOR_CATEGORIES = ["venue", "caterer"] as const;

function ledgerCategories(dataset: Dataset): string[] {
  return [...new Set(dataset.ledger.map((entry) => entry.category))];
}

function selectLedger(dataset: Dataset, category: unknown): LedgerEntry[] {
  if (typeof category !== "string" || category.trim() === "") return dataset.ledger;
  const wanted = category.trim().toLowerCase();
  const entries = dataset.ledger.filter((entry) => entry.category === wanted);
  if (entries.length === 0) {
    throw new ToolError(
      "not_found",
      `No ledger entries in category "${category}". Categories: ${ledgerCategories(dataset).join(", ")}.`,
    );
  }
  return entries;
}

export const calculateTool: ToolDefinition = {
  name: "calculate",
  description: "Evaluate an arithmetic expression. Supports + - * / and parentheses on plain numbers.",
  parameters: {
    type: "object",
    properties: { expression: { type: "string", description: "For example: (148 * 1150) + (32 * 1600)" } },
    required: ["expression"],
    additionalProperties: false,
  },
  execute(args) {
    return { result: evaluateExpression(String(args.expression)) };
  },
};

/* ------------------------------- v1 tools -------------------------------- */

export function vendorCatalogBefore(dataset: Dataset): Record<string, unknown> {
  return {
    venues: dataset.venues.map((venue) => ({ id: venue.id, name: venue.name, capacity: venue.capacity, rent: venue.rentText })),
    caterers: dataset.caterers.map((caterer) => ({
      id: caterer.id,
      name: caterer.name,
      per_plate: caterer.perPlateText,
      minimum_plates: caterer.minimumPlates,
    })),
  };
}

export function vendorToolsBefore(dataset: Dataset): ToolDefinition[] {
  const getVendorQuotes: ToolDefinition = {
    name: "get_vendor_quotes",
    description: "Get vendor quotes for a category.",
    parameters: {
      type: "object",
      properties: { category: { type: "string", enum: VENDOR_CATEGORIES } },
      required: ["category"],
      additionalProperties: false,
    },
    execute(args) {
      const catalog = vendorCatalogBefore(dataset);
      return args.category === "venue" ? catalog.venues : catalog.caterers;
    },
  };

  const checkVenueAvailability: ToolDefinition = {
    name: "check_venue_availability",
    description: "Check whether a venue is free on a date.",
    parameters: {
      type: "object",
      properties: {
        venue_id: { type: "string", description: "Venue id" },
        // v1 never tells the model which date format it wants.
        date: { type: "string", description: "Date to check" },
      },
      required: ["venue_id", "date"],
      additionalProperties: false,
    },
    execute(args) {
      const venue = dataset.venues.find((candidate) => candidate.id === args.venue_id);
      if (!venue) throw new ToolError("not_found", `Unknown venue id "${String(args.venue_id)}"`);
      const date = String(args.date);
      // The booking sheet stores DD-MM-YYYY, so v1 only accepts exactly that.
      if (!/^\d{2}-\d{2}-\d{4}$/.test(date)) throw new ToolError("invalid_date", `Date "${date}" is not DD-MM-YYYY`);
      return { venue_id: venue.id, date, available: !venue.bookedDates.includes(date) };
    },
  };

  const ledgerSummary: ToolDefinition = {
    name: "ledger_summary",
    description: "Totals from the payments ledger: agreed, paid and due.",
    parameters: {
      type: "object",
      properties: { category: { type: "string", description: "Optional ledger category" } },
      required: [],
      additionalProperties: false,
    },
    execute(args) {
      const entries = selectLedger(dataset, args.category);
      let agreed = 0;
      let paid = 0;
      for (const entry of entries) {
        agreed += parseAmountNaive(entry.agreedText);
        paid += parseAmountNaive(entry.paidText);
      }
      return { entries: entries.length, agreed_total: agreed, paid_total: paid, due_total: agreed - paid };
    },
  };

  return [getVendorQuotes, checkVenueAvailability, ledgerSummary, calculateTool];
}

/* ------------------------------- v2 tools -------------------------------- */

function findVenue(dataset: Dataset, reference: string): Venue {
  const wanted = reference.trim().toLowerCase();
  const venue = dataset.venues.find((candidate) => candidate.id.toLowerCase() === wanted || candidate.name.toLowerCase() === wanted);
  if (!venue) {
    const known = dataset.venues.map((candidate) => `${candidate.id} (${candidate.name})`).join(", ");
    throw new ToolError("not_found", `Unknown venue "${reference}". Known venues: ${known}.`);
  }
  return venue;
}

function parseLedgerAmount(entry: LedgerEntry, field: "agreed" | "paid"): number {
  const text = field === "agreed" ? entry.agreedText : entry.paidText;
  try {
    return parseAmountINR(text);
  } catch (error) {
    if (error instanceof AmountParseError) {
      // Refuse to total a ledger with an unreadable row instead of silently counting it as zero.
      throw new ToolError("unparseable_amount", `Ledger entry ${entry.id} (${entry.vendor}) has an unreadable ${field} amount: "${text}"`);
    }
    throw error;
  }
}

export function vendorToolsAfter(dataset: Dataset): ToolDefinition[] {
  const getVendorQuotes: ToolDefinition = {
    name: "get_vendor_quotes",
    description:
      "Get vendor quotes for a category. Every amount is returned both as the vendor wrote it and as whole rupees (*_inr); " +
      "use the *_inr numbers for arithmetic.",
    parameters: {
      type: "object",
      properties: { category: { type: "string", enum: VENDOR_CATEGORIES } },
      required: ["category"],
      additionalProperties: false,
    },
    execute(args) {
      if (args.category === "venue") {
        return dataset.venues.map((venue) => ({
          id: venue.id,
          name: venue.name,
          capacity: venue.capacity,
          rent: venue.rentText,
          rent_inr: parseAmountINR(venue.rentText),
        }));
      }
      return dataset.caterers.map((caterer) => ({
        id: caterer.id,
        name: caterer.name,
        minimum_plates: caterer.minimumPlates,
        per_plate_inr: {
          veg: parseAmountINR(caterer.perPlateText.veg),
          jain: parseAmountINR(caterer.perPlateText.jain),
          nonveg: parseAmountINR(caterer.perPlateText.nonveg),
        },
      }));
    },
  };

  const checkVenueAvailability: ToolDefinition = {
    name: "check_venue_availability",
    description: "Check whether a venue is free on a date. Also returns the venue's capacity.",
    parameters: {
      type: "object",
      properties: {
        venue: { type: "string", description: 'Venue id or exact name, for example "V1" or "Lakeview Lawns".' },
        date: { type: "string", description: "Date as YYYY-MM-DD, for example 2027-02-14." },
      },
      required: ["venue", "date"],
      additionalProperties: false,
    },
    execute(args) {
      const venue = findVenue(dataset, String(args.venue));
      const date = parseFlexibleDate(String(args.date));
      if (!date) {
        throw new ToolError("invalid_date", `Could not read "${String(args.date)}" as a date. Use YYYY-MM-DD, for example 2027-02-14.`);
      }
      return {
        venue_id: venue.id,
        venue: venue.name,
        date: toIsoDate(date),
        available: !venue.bookedDates.includes(toSheetDate(date)),
        capacity: venue.capacity,
      };
    },
  };

  const ledgerSummary: ToolDefinition = {
    name: "ledger_summary",
    description:
      "Totals from the payments ledger in whole rupees: agreed, paid and still due. " +
      "Optionally limited to one category. Amounts written as lakh or crore are already converted.",
    parameters: {
      type: "object",
      properties: { category: { type: "string", description: `One of: ${ledgerCategories(dataset).join(", ")}. Omit for everything.` } },
      required: [],
      additionalProperties: false,
    },
    execute(args) {
      const entries = selectLedger(dataset, args.category);
      let agreed = 0;
      let paid = 0;
      for (const entry of entries) {
        agreed += parseLedgerAmount(entry, "agreed");
        paid += parseLedgerAmount(entry, "paid");
      }
      return {
        entries: entries.length,
        agreed_total_inr: agreed,
        paid_total_inr: paid,
        due_total_inr: agreed - paid,
        formatted: { agreed: formatINR(agreed), paid: formatINR(paid), due: formatINR(agreed - paid) },
      };
    },
  };

  return [getVendorQuotes, checkVenueAvailability, ledgerSummary, calculateTool];
}
