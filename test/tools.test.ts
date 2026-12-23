import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDataset } from "../src/data.ts";
import { evaluateExpression } from "../src/tools/calculate.ts";
import { parseFlexibleDate, toIsoDate, toSheetDate } from "../src/tools/dates.ts";
import { filterGuests, findDuplicatesIndexed, findDuplicatesPairwise } from "../src/tools/guests.ts";
import { buildTools, ToolError } from "../src/tools/index.ts";
import type { ToolArgs, ToolDefinition } from "../src/tools/index.ts";
import { validateArgs } from "../src/tools/validate.ts";
import { dataset } from "./helpers.ts";

function tool(mode: "before" | "after", name: string): ToolDefinition {
  const found = buildTools(mode, dataset).find((candidate) => candidate.name === name);
  assert.ok(found, `tool ${name} exists in ${mode}`);
  return found;
}

const run = (mode: "before" | "after", name: string, args: ToolArgs = {}): unknown => tool(mode, name).execute(args);

describe("dataset", () => {
  it("is deterministic for a seed", () => {
    assert.deepEqual(buildDataset({ seed: 7, guestCount: 80 }), buildDataset({ seed: 7, guestCount: 80 }));
    assert.notDeepEqual(buildDataset({ seed: 7, guestCount: 80 }).guests, buildDataset({ seed: 8, guestCount: 80 }).guests);
  });
  it("has the requested number of guests with unique ids", () => {
    assert.equal(dataset.guests.length, 240);
    assert.equal(new Set(dataset.guests.map((guest) => guest.id)).size, 240);
  });
  it("plants duplicates across the two families", () => {
    assert.ok(dataset.plantedDuplicates.length >= 3);
    for (const [firstId, secondId] of dataset.plantedDuplicates) {
      const first = dataset.guests.find((guest) => guest.id === firstId);
      const second = dataset.guests.find((guest) => guest.id === secondId);
      assert.ok(first && second);
      assert.equal(first.name, second.name);
      assert.notEqual(first.side, second.side);
      assert.notEqual(first.phone, second.phone, "the phone is typed differently on each list");
    }
  });
});

describe("validateArgs", () => {
  const schema = tool("after", "search_guests").parameters;
  it("accepts valid arguments", () => {
    assert.deepEqual(validateArgs(schema, { event: "wedding", rsvp: "confirmed", limit: 5, fields: ["name", "city"], outstation: true }), []);
  });
  it("reports unknown arguments, bad enums, bad types and out-of-range numbers", () => {
    assert.match(validateArgs(schema, { evnt: "wedding" }).join(), /unknown argument "evnt"/);
    assert.match(validateArgs(schema, { event: "party" }).join(), /must be one of/);
    assert.match(validateArgs(schema, { outstation: "yes" }).join(), /true or false/);
    assert.match(validateArgs(schema, { limit: 500 }).join(), /at most 50/);
    assert.match(validateArgs(schema, { limit: 2.5 }).join(), /integer/);
    assert.match(validateArgs(schema, { fields: ["salary"] }).join(), /must be one of/);
    assert.match(validateArgs(schema, { fields: "name" }).join(), /must be an array/);
  });
  it("reports missing required arguments", () => {
    assert.match(validateArgs(tool("after", "calculate").parameters, {}).join(), /missing required argument "expression"/);
  });
});

describe("calculate", () => {
  it("evaluates arithmetic with precedence and parentheses", () => {
    assert.equal(evaluateExpression("(148 * 1150) + (32 * 1600)"), 221_400);
    assert.equal(evaluateExpression("4500000 - 3538000"), 962_000);
    assert.equal(evaluateExpression("-3 + 10 / 4"), -0.5);
    assert.equal(evaluateExpression("0.1 + 0.2"), 0.3);
  });
  it("rejects everything that is not arithmetic", () => {
    for (const bad of ["1,50,000 * 2", "2 lakh", "process.exit()", "2 +", "(1 + 2", "1 / 0", "", "2 ** 3"]) {
      assert.throws(() => evaluateExpression(bad), ToolError, bad);
    }
  });
});

describe("parseFlexibleDate", () => {
  for (const text of ["2027-02-14", "14-02-2027", "14/02/2027", "14.02.2027", "14 Feb 2027", "14th February 2027", "February 14, 2027", "feb 14 2027"]) {
    it(`reads "${text}"`, () => {
      const date = parseFlexibleDate(text);
      assert.ok(date);
      assert.equal(toIsoDate(date), "2027-02-14");
      assert.equal(toSheetDate(date), "14-02-2027");
    });
  }
  it("rejects impossible or unreadable dates", () => {
    for (const text of ["2027-02-30", "31/04/2027", "next Sunday", "14 Smarch 2027", "", "2027-13-01"]) {
      assert.equal(parseFlexibleDate(text), undefined, text);
    }
  });
});

describe("guest tools", () => {
  const confirmedSangeet = filterGuests(dataset.guests, { event: "sangeet", rsvp: "confirmed" });

  it("v1 search_guests returns every matching row with every field", () => {
    const rows = run("before", "search_guests", { event: "sangeet", rsvp: "confirmed" }) as Array<Record<string, unknown>>;
    assert.equal(rows.length, confirmedSangeet.length);
    assert.ok(rows.every((row) => "phone" in row && "possible_duplicate_of" in row));
  });

  it("v2 search_guests caps rows and fields but reports the true total", () => {
    const result = run("after", "search_guests", { event: "sangeet", rsvp: "confirmed" }) as { total_matches: number; returned: number; truncated: boolean; guests: Array<Record<string, unknown>> };
    assert.equal(result.total_matches, confirmedSangeet.length);
    assert.equal(result.returned, 10);
    assert.equal(result.truncated, true);
    assert.deepEqual(Object.keys(result.guests[0] ?? {}), ["id", "name"]);
  });

  it("v2 count_guests matches a direct count, with groups that add up", () => {
    const result = run("after", "count_guests", { event: "sangeet", rsvp: "confirmed", group_by: "diet" }) as { total: number; groups: Record<string, number> };
    assert.equal(result.total, confirmedSangeet.length);
    assert.equal(Object.values(result.groups).reduce((sum, value) => sum + value, 0), result.total);
    assert.equal(result.groups.jain, confirmedSangeet.filter((guest) => guest.diet === "jain").length);
  });

  it("count_guests is a v2-only tool", () => {
    assert.equal(buildTools("before", dataset).some((candidate) => candidate.name === "count_guests"), false);
  });

  it("rejects rsvp without an event", () => {
    assert.throws(() => run("after", "count_guests", { rsvp: "confirmed" }), ToolError);
    assert.throws(() => run("after", "count_guests", { group_by: "rsvp" }), ToolError);
  });

  it("both duplicate finders agree with the planted duplicates", () => {
    const expected = dataset.plantedDuplicates.map(([first, second]) => [first, second].sort().join("+")).sort();
    const ids = (pairs: Array<{ first: { id: string }; second: { id: string } }>): string[] =>
      pairs.map((pair) => [pair.first.id, pair.second.id].sort().join("+")).sort();
    assert.deepEqual(ids(findDuplicatesPairwise(dataset.guests)), expected);
    assert.deepEqual(ids(findDuplicatesIndexed(dataset.guests)), expected);
  });

  it("v2 find_duplicate_guests returns a count and compact pairs", () => {
    const result = run("after", "find_duplicate_guests") as { duplicate_count: number; pairs: unknown[] };
    assert.equal(result.duplicate_count, dataset.plantedDuplicates.length);
    assert.ok(JSON.stringify(result).length < 2_000);
  });
});

describe("vendor tools", () => {
  const truth = {
    agreed: dataset.ledger.reduce((sum, entry) => sum + entry.agreedInr, 0),
    paid: dataset.ledger.reduce((sum, entry) => sum + entry.paidInr, 0),
  };

  it("v1 ledger_summary is wrong without failing: lakh amounts are read as single digits", () => {
    const result = run("before", "ledger_summary") as { agreed_total: number; paid_total: number };
    assert.notEqual(result.agreed_total, truth.agreed);
    assert.ok(result.agreed_total < truth.agreed / 5, "the big-ticket lakh entries all but vanish");
  });

  it("v2 ledger_summary matches the stored rupee amounts", () => {
    const result = run("after", "ledger_summary") as { agreed_total_inr: number; paid_total_inr: number; due_total_inr: number };
    assert.equal(result.agreed_total_inr, truth.agreed);
    assert.equal(result.paid_total_inr, truth.paid);
    assert.equal(result.due_total_inr, truth.agreed - truth.paid);
  });

  it("ledger_summary filters by category and names the categories when the category is unknown", () => {
    const venue = run("after", "ledger_summary", { category: "Venue" }) as { entries: number; agreed_total_inr: number };
    assert.equal(venue.entries, 1);
    assert.equal(venue.agreed_total_inr, 1_200_000);
    assert.throws(() => run("after", "ledger_summary", { category: "fireworks" }), /Categories: venue, catering/);
  });

  it("v2 quotes carry parsed rupee amounts that match the dataset", () => {
    const venues = run("after", "get_vendor_quotes", { category: "venue" }) as Array<{ id: string; rent_inr: number }>;
    for (const venue of venues) assert.equal(venue.rent_inr, dataset.venues.find((candidate) => candidate.id === venue.id)?.rentInr);
    const caterers = run("after", "get_vendor_quotes", { category: "caterer" }) as Array<{ id: string; per_plate_inr: Record<string, number> }>;
    for (const caterer of caterers) assert.deepEqual(caterer.per_plate_inr, dataset.caterers.find((candidate) => candidate.id === caterer.id)?.perPlateInr);
  });

  it("v1 availability only accepts DD-MM-YYYY", () => {
    assert.throws(() => run("before", "check_venue_availability", { venue_id: "V1", date: "2027-02-14" }), ToolError);
    assert.deepEqual(run("before", "check_venue_availability", { venue_id: "V1", date: "14-02-2027" }), { venue_id: "V1", date: "14-02-2027", available: true });
    assert.deepEqual(run("before", "check_venue_availability", { venue_id: "V2", date: "14-02-2027" }), { venue_id: "V2", date: "14-02-2027", available: false });
  });

  it("v2 availability accepts common date spellings, venue names, and explains failures", () => {
    for (const date of ["2027-02-14", "14 Feb 2027", "14/02/2027", "14-02-2027"]) {
      const result = run("after", "check_venue_availability", { venue: "lakeview lawns", date }) as Record<string, unknown>;
      assert.deepEqual(result, { venue_id: "V1", venue: "Lakeview Lawns", date: "2027-02-14", available: true, capacity: 450 });
    }
    assert.equal((run("after", "check_venue_availability", { venue: "V3", date: "2027-02-14" }) as { available: boolean }).available, false);
    assert.throws(() => run("after", "check_venue_availability", { venue: "V1", date: "soon" }), /Use YYYY-MM-DD/);
    assert.throws(() => run("after", "check_venue_availability", { venue: "Taj", date: "2027-02-14" }), /Known venues: V1 \(Lakeview Lawns\)/);
  });
});
