import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AmountParseError, extractNumbers, formatINR, parseAmountINR, parseAmountNaive } from "../src/money.ts";

describe("parseAmountINR", () => {
  const cases: Array<[string, number]> = [
    ["₹1,50,000", 150_000],
    ["12 lakh", 1_200_000],
    ["4.5 L", 450_000],
    ["8.5 L", 850_000],
    ["2.75 lakhs", 275_000],
    ["3 lacs", 300_000],
    ["1.2 Cr", 12_000_000],
    ["2 crore", 20_000_000],
    ["85k", 85_000],
    ["Rs. 65,000", 65_000],
    ["₹1,150 per plate", 1_150],
    ["₹0", 0],
    ["48000", 48_000],
  ];
  for (const [text, rupees] of cases) {
    it(`reads "${text}" as ${rupees}`, () => assert.equal(parseAmountINR(text), rupees));
  }

  it("throws on text with no amount instead of returning zero", () => {
    assert.throws(() => parseAmountINR("to be confirmed"), AmountParseError);
    assert.throws(() => parseAmountINR(""), AmountParseError);
  });
});

describe("parseAmountNaive (the v1 bug)", () => {
  it("handles grouped digits", () => assert.equal(parseAmountNaive("₹3,00,000"), 300_000));
  it("silently drops the unit, which is the bug", () => {
    assert.equal(parseAmountNaive("12 lakh"), 12);
    assert.equal(parseAmountNaive("4.5 L"), 4.5);
  });
});

describe("formatINR", () => {
  it("uses Indian digit grouping", () => {
    assert.equal(formatINR(3_538_000), "₹35,38,000");
    assert.equal(formatINR(162_500), "₹1,62,500");
    assert.equal(formatINR(999), "₹999");
    assert.equal(formatINR(1_000), "₹1,000");
    assert.equal(formatINR(-121_975), "-₹1,21,975");
  });
  it("round-trips through the parser", () => {
    for (const value of [0, 7, 1_150, 65_000, 450_000, 3_538_000, 12_000_000]) assert.equal(parseAmountINR(formatINR(value)), value);
  });
});

describe("extractNumbers", () => {
  it("expands units and reads both grouping styles", () => {
    assert.deepEqual(extractNumbers("Committed ₹35,38,000 of 45 lakh, 148 guests, 1.2 Cr ceiling, $1,000,000"), [3_538_000, 4_500_000, 148, 12_000_000, 1_000_000]);
  });
  it("does not treat ordinary words as units", () => {
    assert.deepEqual(extractNumbers("450 lawns, 2 lists, 5 km"), [450, 2, 5]);
  });
  it("returns nothing for text without digits", () => assert.deepEqual(extractNumbers("no numbers here"), []));
});
