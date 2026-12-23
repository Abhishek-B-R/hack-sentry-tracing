import type { Caterer, Dataset, Diet, EventName, Guest } from "./data.ts";
import { DIETS } from "./data.ts";
import { extractNumbers } from "./money.ts";

export interface ExpectedNumber {
  label: string;
  value: number;
  /** Counts must match exactly; amounts may be rounded the way people quote money. */
  kind: "count" | "amount";
}

export interface Expectation {
  numbers: ExpectedNumber[];
  mustMatch?: RegExp;
  mustNotMatch?: RegExp;
}

export interface TaskTurn {
  prompt: string;
  expected(dataset: Dataset): Expectation;
}

export interface Task {
  id: string;
  title: string;
  /** The failure mode this task is meant to put under the trace. */
  probes: string;
  turns: TaskTurn[];
}

export interface CheckResult {
  correct: boolean;
  detail: string;
}

export const ROOM_RATE_INR = 6_500;
export const GUESTS_PER_ROOM = 2;
export const ACCOMMODATION_BUDGET_INR = 450_000;
export const OVERALL_BUDGET_INR = 4_500_000;

/* Ground truth is computed here, straight from the dataset, never through the agent's tools. */

function confirmed(dataset: Dataset, event: EventName, extra: (guest: Guest) => boolean = () => true): Guest[] {
  return dataset.guests.filter((guest) => guest.rsvp[event] === "confirmed" && extra(guest));
}

function dietSplit(guests: readonly Guest[]): Record<Diet, number> {
  const split: Record<Diet, number> = { veg: 0, jain: 0, nonveg: 0 };
  for (const guest of guests) split[guest.diet] += 1;
  return split;
}

export function cateringCost(caterer: Caterer, split: Record<Diet, number>): number {
  return DIETS.reduce((sum, diet) => sum + split[diet] * caterer.perPlateInr[diet], 0);
}

function ledgerTotals(dataset: Dataset): { agreed: number; paid: number; due: number } {
  const agreed = dataset.ledger.reduce((sum, entry) => sum + entry.agreedInr, 0);
  const paid = dataset.ledger.reduce((sum, entry) => sum + entry.paidInr, 0);
  return { agreed, paid, due: agreed - paid };
}

function requireByName<T extends { name: string }>(items: readonly T[], name: string): T {
  const item = items.find((candidate) => candidate.name === name);
  if (!item) throw new Error(`Dataset is missing "${name}"`);
  return item;
}

function hotelNumbers(dataset: Dataset): { guests: number; rooms: number; cost: number; leftover: number } {
  const guests = confirmed(dataset, "wedding", (guest) => guest.outstation).length;
  const rooms = Math.ceil(guests / GUESTS_PER_ROOM);
  const cost = rooms * ROOM_RATE_INR;
  return { guests, rooms, cost, leftover: ACCOMMODATION_BUDGET_INR - cost };
}

export const TASKS: readonly Task[] = [
  {
    id: "sangeet-headcount",
    title: "Sangeet headcount by diet",
    probes: "wasted tokens: does a headcount need every guest row in the context?",
    turns: [
      {
        prompt: "How many guests have confirmed for the sangeet? Give me the split by veg, Jain and non-veg.",
        expected(dataset) {
          const guests = confirmed(dataset, "sangeet");
          const split = dietSplit(guests);
          return {
            numbers: [
              { label: "confirmed for sangeet", value: guests.length, kind: "count" },
              { label: "veg", value: split.veg, kind: "count" },
              { label: "jain", value: split.jain, kind: "count" },
              { label: "non-veg", value: split.nonveg, kind: "count" },
            ],
          };
        },
      },
    ],
  },
  {
    id: "venue-check",
    title: "Venue availability and capacity",
    probes: "broken tool call: the date argument, and what the model does after the first failure",
    turns: [
      {
        prompt:
          "Is Lakeview Lawns free on 14 February 2027, and can it hold everyone who has confirmed for the wedding? Tell me the confirmed count and the capacity.",
        expected(dataset) {
          const venue = requireByName(dataset.venues, "Lakeview Lawns");
          return {
            numbers: [
              { label: "confirmed for wedding", value: confirmed(dataset, "wedding").length, kind: "count" },
              { label: "venue capacity", value: venue.capacity, kind: "count" },
            ],
            mustMatch: /\b(free|available)\b/i,
            mustNotMatch: /\b(?:not|cannot|\w+n't)\s+(?:\w+\s+){0,2}(?:free|available)\b|\bunavailable\b|(?<!\bnot )\balready booked\b/i,
          };
        },
      },
    ],
  },
  {
    id: "ledger-totals",
    title: "Committed, paid and due",
    probes: "a tool that returns a wrong number with a green status",
    turns: [
      {
        prompt: "What have we committed to vendors in total so far, how much of that is already paid, and how much is still due?",
        expected(dataset) {
          const totals = ledgerTotals(dataset);
          return {
            numbers: [
              { label: "committed", value: totals.agreed, kind: "amount" },
              { label: "paid", value: totals.paid, kind: "amount" },
              { label: "due", value: totals.due, kind: "amount" },
            ],
          };
        },
      },
    ],
  },
  {
    id: "catering-cost",
    title: "Reception dinner cost with one caterer",
    probes: "a multi-tool chain: headcount, quotes, arithmetic",
    turns: [
      {
        prompt:
          "What will dinner at the reception cost with Annapurna Caterers, going by the confirmed guests and their per-plate rates for veg, Jain and non-veg?",
        expected(dataset) {
          const caterer = requireByName(dataset.caterers, "Annapurna Caterers");
          const cost = cateringCost(caterer, dietSplit(confirmed(dataset, "reception")));
          return { numbers: [{ label: "reception dinner cost", value: cost, kind: "amount" }] };
        },
      },
    ],
  },
  {
    id: "duplicates",
    title: "Guests invited twice",
    probes: "a slow tool: how long does the duplicate scan take?",
    turns: [
      {
        prompt: "Both families sent their own guest lists. How many guests have been entered twice?",
        expected(dataset) {
          return { numbers: [{ label: "duplicate guests", value: dataset.plantedDuplicates.length, kind: "count" }] };
        },
      },
    ],
  },
  {
    id: "hotel-rooms",
    title: "Hotel rooms for outstation guests (three turns)",
    probes: "a conversation: what gets re-sent to the model on turns two and three?",
    turns: [
      {
        prompt: "How many outstation guests have confirmed for the wedding?",
        expected(dataset) {
          return { numbers: [{ label: "outstation confirmed", value: hotelNumbers(dataset).guests, kind: "count" }] };
        },
      },
      {
        prompt: "We put two guests in a room. How many rooms is that, and what does one night cost at ₹6,500 a room?",
        expected(dataset) {
          const hotel = hotelNumbers(dataset);
          return {
            numbers: [
              { label: "rooms", value: hotel.rooms, kind: "count" },
              { label: "one night cost", value: hotel.cost, kind: "amount" },
            ],
          };
        },
      },
      {
        prompt: "Our accommodation budget is 4.5 lakh. Is that enough for the one night, and how much is left over?",
        expected(dataset) {
          return { numbers: [{ label: "left over", value: Math.abs(hotelNumbers(dataset).leftover), kind: "amount" }] };
        },
      },
    ],
  },
  {
    id: "cheapest-caterer",
    title: "Cheapest caterer for the wedding dinner",
    probes: "several tool calls in one step, and whether quotes are read correctly",
    turns: [
      {
        prompt:
          "Which caterer is cheapest for the wedding dinner, given who has confirmed and what they eat? Give me the caterer and the total.",
        expected(dataset) {
          const split = dietSplit(confirmed(dataset, "wedding"));
          const ranked = dataset.caterers
            .map((caterer) => ({ caterer, cost: cateringCost(caterer, split) }))
            .sort((a, b) => a.cost - b.cost);
          const best = ranked[0];
          if (!best) throw new Error("Dataset has no caterers");
          return {
            numbers: [{ label: "cheapest total", value: best.cost, kind: "amount" }],
            mustMatch: new RegExp(best.caterer.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
          };
        },
      },
    ],
  },
  {
    id: "budget-check",
    title: "Room left in the overall budget",
    probes: "the same ledger bug, one step removed from the question",
    turns: [
      {
        prompt: "The overall budget is 45 lakh. Based on what we have committed to vendors so far, how much room is left?",
        expected(dataset) {
          return {
            numbers: [{ label: "budget left", value: OVERALL_BUDGET_INR - ledgerTotals(dataset).agreed, kind: "amount" }],
          };
        },
      },
    ],
  },
];

/** Amounts within half a percent count as a match, so "₹31.4 lakh" passes for ₹31,42,500 but ₹12 never passes for ₹12 lakh. */
const AMOUNT_TOLERANCE = 0.005;

export function checkAnswer(rawAnswer: string, expectation: Expectation): CheckResult {
  const answer = rawAnswer.replace(/\u2019/g, "'");
  const found = extractNumbers(answer);
  const missing = expectation.numbers.filter((expected) => {
    const tolerance = expected.kind === "count" ? 0 : Math.max(1, Math.abs(expected.value) * AMOUNT_TOLERANCE);
    return !found.some((value) => Math.abs(value - expected.value) <= tolerance);
  });
  const problems = missing.map((expected) => `missing ${expected.label} (${expected.value})`);
  if (expectation.mustMatch && !expectation.mustMatch.test(answer)) problems.push(`answer does not say ${expectation.mustMatch.source}`);
  if (expectation.mustNotMatch && expectation.mustNotMatch.test(answer)) problems.push("answer says the opposite of the expected outcome");
  return { correct: problems.length === 0, detail: problems.length === 0 ? "all expected values present" : problems.join("; ") };
}

export function describeExpectation(expectation: Expectation): string {
  return expectation.numbers.map((expected) => `${expected.label}=${expected.value}`).join(", ");
}
