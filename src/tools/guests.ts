import { DIETS, EVENTS, RSVPS, SIDES } from "../data.ts";
import type { Dataset, Diet, EventName, Guest, Rsvp, Side } from "../data.ts";
import { ToolError } from "./types.ts";
import type { PropertySchema, ToolArgs, ToolDefinition } from "./types.ts";

export interface GuestFilters {
  event?: EventName;
  rsvp?: Rsvp;
  side?: Side;
  diet?: Diet;
  outstation?: boolean;
}

const FILTER_PROPERTIES: Record<string, PropertySchema> = {
  event: { type: "string", enum: EVENTS, description: "Only guests invited to this event." },
  rsvp: { type: "string", enum: RSVPS, description: "RSVP status for the chosen event. Needs `event`." },
  side: { type: "string", enum: SIDES, description: "Which family invited the guest." },
  diet: { type: "string", enum: DIETS, description: "Meal preference." },
  outstation: { type: "boolean", description: "true for guests travelling in from another city." },
};

export function readFilters(args: ToolArgs): GuestFilters {
  const filters: GuestFilters = {};
  if (typeof args.event === "string") filters.event = args.event as EventName;
  if (typeof args.rsvp === "string") filters.rsvp = args.rsvp as Rsvp;
  if (typeof args.side === "string") filters.side = args.side as Side;
  if (typeof args.diet === "string") filters.diet = args.diet as Diet;
  if (typeof args.outstation === "boolean") filters.outstation = args.outstation;
  if (filters.rsvp && !filters.event) {
    throw new ToolError("invalid_arguments", '"rsvp" needs an "event" to check the RSVP against, for example event: "wedding".');
  }
  return filters;
}

export function filterGuests(guests: readonly Guest[], filters: GuestFilters): Guest[] {
  return guests.filter((guest) => {
    if (filters.event) {
      const status = guest.rsvp[filters.event];
      if (status === undefined) return false;
      if (filters.rsvp && status !== filters.rsvp) return false;
    }
    if (filters.side && guest.side !== filters.side) return false;
    if (filters.diet && guest.diet !== filters.diet) return false;
    if (filters.outstation !== undefined && guest.outstation !== filters.outstation) return false;
    return true;
  });
}

export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, "").slice(-10);
}

function levenshtein(a: string, b: string): number {
  const previous: number[] = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0] ?? 0;
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j] ?? 0;
      const left = previous[j - 1] ?? 0;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      previous[j] = Math.min(above + 1, left + 1, diagonal + cost);
      diagonal = above;
    }
  }
  return previous[b.length] ?? 0;
}

export interface DuplicatePair {
  first: Guest;
  second: Guest;
}

/**
 * v1 duplicate finder, kept on purpose. It compares every guest with every
 * other guest, re-normalising both phone numbers and scoring name similarity
 * for each pair. Correct, and quadratic.
 */
export function findDuplicatesPairwise(guests: readonly Guest[]): DuplicatePair[] {
  const pairs: DuplicatePair[] = [];
  for (let i = 0; i < guests.length; i += 1) {
    for (let j = 0; j < guests.length; j += 1) {
      if (i === j) continue;
      const first = guests[i];
      const second = guests[j];
      if (!first || !second) continue;
      const samePhone = normalizePhone(first.phone) === normalizePhone(second.phone);
      const nameDistance = levenshtein(first.name.toLowerCase().trim(), second.name.toLowerCase().trim());
      if (samePhone && nameDistance <= 2 && i < j) pairs.push({ first, second });
    }
  }
  return pairs;
}

/** v2 duplicate finder: one pass, phones normalised once, grouped in a map. */
export function findDuplicatesIndexed(guests: readonly Guest[]): DuplicatePair[] {
  const firstByPhone = new Map<string, Guest>();
  const pairs: DuplicatePair[] = [];
  for (const guest of guests) {
    const key = normalizePhone(guest.phone);
    const first = firstByPhone.get(key);
    if (first) pairs.push({ first, second: guest });
    else firstByPhone.set(key, guest);
  }
  return pairs;
}

function countBy(guests: readonly Guest[], key: (guest: Guest) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const guest of guests) {
    const bucket = key(guest);
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  return counts;
}

/* ------------------------------- v1 tools -------------------------------- */

export function guestToolsBefore(dataset: Dataset): ToolDefinition[] {
  const searchGuests: ToolDefinition = {
    name: "search_guests",
    description: "Search the wedding guest list. Returns the matching guests.",
    parameters: { type: "object", properties: FILTER_PROPERTIES, required: [], additionalProperties: false },
    execute(args) {
      const matches = filterGuests(dataset.guests, readFilters(args));
      // Every search re-runs the full pairwise duplicate scan to annotate rows.
      const duplicateOf = new Map<string, string>();
      for (const pair of findDuplicatesPairwise(dataset.guests)) {
        duplicateOf.set(pair.second.id, pair.first.id);
        duplicateOf.set(pair.first.id, pair.second.id);
      }
      return matches.map((guest) => ({ ...guest, possible_duplicate_of: duplicateOf.get(guest.id) ?? null }));
    },
  };

  const findDuplicates: ToolDefinition = {
    name: "find_duplicate_guests",
    description: "Find guests who appear on both the bride's and the groom's list.",
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    execute() {
      return findDuplicatesPairwise(dataset.guests);
    },
  };

  return [searchGuests, findDuplicates];
}

/* ------------------------------- v2 tools -------------------------------- */

const GUEST_FIELDS = ["id", "name", "side", "relation", "city", "outstation", "phone", "diet", "rsvp"] as const;
type GuestField = (typeof GUEST_FIELDS)[number];
const GROUP_KEYS = ["diet", "side", "city", "relation", "rsvp"] as const;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_DUPLICATE_PAIRS_RETURNED = 25;

export function guestToolsAfter(dataset: Dataset): ToolDefinition[] {
  let duplicateCache: DuplicatePair[] | undefined;
  const duplicates = (): DuplicatePair[] => {
    duplicateCache ??= findDuplicatesIndexed(dataset.guests);
    return duplicateCache;
  };

  const countGuests: ToolDefinition = {
    name: "count_guests",
    description:
      "Count guests matching the filters, optionally broken down by one field. " +
      "Use this for any headcount question; it returns numbers only, never the guest rows.",
    parameters: {
      type: "object",
      properties: {
        ...FILTER_PROPERTIES,
        group_by: { type: "string", enum: GROUP_KEYS, description: 'Break the count down by this field. "rsvp" needs `event`.' },
      },
      required: [],
      additionalProperties: false,
    },
    execute(args) {
      const filters = readFilters(args);
      const matches = filterGuests(dataset.guests, filters);
      const groupBy = typeof args.group_by === "string" ? args.group_by : undefined;
      if (!groupBy) return { total: matches.length };
      if (groupBy === "rsvp") {
        const event = filters.event;
        if (!event) {
          throw new ToolError("invalid_arguments", 'group_by "rsvp" needs an "event", for example event: "sangeet".');
        }
        return { total: matches.length, groups: countBy(matches, (guest) => guest.rsvp[event] ?? "not_invited") };
      }
      const key = groupBy as Exclude<(typeof GROUP_KEYS)[number], "rsvp">;
      return { total: matches.length, groups: countBy(matches, (guest) => String(guest[key])) };
    },
  };

  const searchGuests: ToolDefinition = {
    name: "search_guests",
    description:
      "List individual guests matching the filters. Returns at most `limit` rows with only the requested fields, " +
      "plus total_matches. For headcounts use count_guests instead.",
    parameters: {
      type: "object",
      properties: {
        ...FILTER_PROPERTIES,
        fields: {
          type: "array",
          items: { type: "string", enum: GUEST_FIELDS },
          description: "Fields to return per guest. Defaults to id and name.",
        },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, description: `Rows to return. Defaults to ${DEFAULT_LIMIT}.` },
      },
      required: [],
      additionalProperties: false,
    },
    execute(args) {
      const matches = filterGuests(dataset.guests, readFilters(args));
      const fields: GuestField[] =
        Array.isArray(args.fields) && args.fields.length > 0 ? (args.fields as GuestField[]) : ["id", "name"];
      const limit = typeof args.limit === "number" ? args.limit : DEFAULT_LIMIT;
      const rows = matches.slice(0, limit).map((guest) => {
        const row: Record<string, unknown> = {};
        for (const field of fields) row[field] = guest[field];
        return row;
      });
      return { total_matches: matches.length, returned: rows.length, truncated: matches.length > rows.length, guests: rows };
    },
  };

  const findDuplicates: ToolDefinition = {
    name: "find_duplicate_guests",
    description:
      "Find guests entered twice (same phone number on both families' lists). " +
      "Returns duplicate_count and a short list of the pairs.",
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    execute() {
      const pairs = duplicates();
      return {
        duplicate_count: pairs.length,
        pairs: pairs.slice(0, MAX_DUPLICATE_PAIRS_RETURNED).map((pair) => ({ ids: [pair.first.id, pair.second.id], name: pair.first.name })),
        pairs_truncated: pairs.length > MAX_DUPLICATE_PAIRS_RETURNED,
      };
    },
  };

  return [countGuests, searchGuests, findDuplicates];
}
