/**
 * A deterministic, synthetic wedding. Every name, phone number and vendor is
 * generated from a seed; none of it describes real people or businesses.
 *
 * Amounts are stored twice: as whole rupees (the truth, used only by the answer
 * checker and the v2 tools) and as the text a vendor would send on WhatsApp
 * ("12 lakh", "₹3,00,000"), which is what the v1 tools read.
 */

export const EVENTS = ["mehendi", "sangeet", "wedding", "reception"] as const;
export type EventName = (typeof EVENTS)[number];

export const DIETS = ["veg", "jain", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const SIDES = ["bride", "groom"] as const;
export type Side = (typeof SIDES)[number];

export const RSVPS = ["confirmed", "declined", "pending"] as const;
export type Rsvp = (typeof RSVPS)[number];

export interface Guest {
  id: string;
  name: string;
  side: Side;
  relation: string;
  city: string;
  outstation: boolean;
  phone: string;
  diet: Diet;
  /** RSVP per event the guest is invited to. Absent key means not invited. */
  rsvp: Partial<Record<EventName, Rsvp>>;
}

export interface Venue {
  id: string;
  name: string;
  capacity: number;
  rentText: string;
  rentInr: number;
  /** Dates as the venue's booking sheet stores them: DD-MM-YYYY. */
  bookedDates: string[];
}

export interface Caterer {
  id: string;
  name: string;
  perPlateText: Record<Diet, string>;
  perPlateInr: Record<Diet, number>;
  minimumPlates: number;
}

export interface LedgerEntry {
  id: string;
  category: string;
  vendor: string;
  agreedText: string;
  agreedInr: number;
  paidText: string;
  paidInr: number;
}

export interface Dataset {
  seed: number;
  homeCity: string;
  weddingDate: string;
  guests: Guest[];
  venues: Venue[];
  caterers: Caterer[];
  ledger: LedgerEntry[];
  /** Pairs of guest ids that are the same person entered by both families. */
  plantedDuplicates: Array<[string, string]>;
}

/** Small seeded PRNG (mulberry32) so the same seed always builds the same wedding. */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST_NAMES = [
  "Aarav", "Aditi", "Akash", "Ananya", "Arjun", "Bhavna", "Chetan", "Deepa", "Dhruv", "Divya",
  "Esha", "Farhan", "Gauri", "Girish", "Harini", "Ishaan", "Jaya", "Karthik", "Kavya", "Lakshmi",
  "Manish", "Meera", "Mohan", "Nandini", "Naveen", "Neha", "Nikhil", "Pooja", "Pranav", "Priya",
  "Rahul", "Rajesh", "Rekha", "Rohan", "Sahana", "Sanjay", "Shreya", "Siddharth", "Sneha", "Suresh",
  "Tanvi", "Tejas", "Uma", "Varun", "Vidya", "Vikram", "Yamini", "Yash", "Zoya", "Ramesh",
] as const;

const LAST_NAMES = [
  "Sharma", "Rao", "Iyer", "Gowda", "Hegde", "Shetty", "Nair", "Menon", "Reddy", "Patil",
  "Kulkarni", "Joshi", "Desai", "Mehta", "Jain", "Shah", "Agarwal", "Gupta", "Verma", "Singh",
  "Kapoor", "Malhotra", "Bhat", "Kamath", "Pai", "Naidu", "Pillai", "Chopra", "Bose", "Das",
] as const;

const RELATIONS = ["family", "family", "friend", "friend", "colleague", "neighbour"] as const;
const OTHER_CITIES = ["Mysuru", "Chennai", "Hyderabad", "Mumbai", "Pune", "Delhi", "Kochi", "Mangaluru"] as const;
const HOME_CITY = "Bengaluru";

function pick<T>(random: () => number, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("pick() called with an empty list");
  return item;
}

function formatInrText(rupees: number): string {
  const digits = String(rupees);
  if (digits.length <= 3) return `₹${digits}`;
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `₹${rest},${digits.slice(-3)}`;
}

function lakhText(rupees: number, unit: "lakh" | "L"): string {
  return `${rupees / 100_000} ${unit}`;
}

function buildGuests(random: () => number, count: number): { guests: Guest[]; duplicates: Array<[string, string]> } {
  const guests: Guest[] = [];
  const usedPhones = new Set<string>();
  const usedNames = new Set<string>();

  const newPhone = (): string => {
    for (;;) {
      const phone = `9${String(Math.floor(random() * 1_000_000_000)).padStart(9, "0")}`;
      if (!usedPhones.has(phone)) {
        usedPhones.add(phone);
        return phone;
      }
    }
  };

  const newName = (): string => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const name = `${pick(random, FIRST_NAMES)} ${pick(random, LAST_NAMES)}`;
      if (!usedNames.has(name)) {
        usedNames.add(name);
        return name;
      }
    }
    // Name space exhausted for very large guest lists: fall back to a numbered name.
    const name = `${pick(random, FIRST_NAMES)} ${pick(random, LAST_NAMES)} ${usedNames.size + 1}`;
    usedNames.add(name);
    return name;
  };

  const duplicateCount = Math.max(3, Math.round(count * 0.04));
  const uniqueCount = count - duplicateCount;

  for (let i = 0; i < uniqueCount; i += 1) {
    const outstation = random() < 0.3;
    const dietRoll = random();
    const diet: Diet = dietRoll < 0.5 ? "veg" : dietRoll < 0.65 ? "jain" : "nonveg";
    const rsvp: Partial<Record<EventName, Rsvp>> = {};
    for (const event of EVENTS) {
      const inviteChance = event === "mehendi" ? 0.45 : event === "sangeet" ? 0.7 : 1;
      if (random() >= inviteChance) continue;
      const roll = random();
      rsvp[event] = roll < 0.68 ? "confirmed" : roll < 0.84 ? "declined" : "pending";
    }
    guests.push({
      id: "",
      name: newName(),
      side: random() < 0.5 ? "bride" : "groom",
      relation: pick(random, RELATIONS),
      city: outstation ? pick(random, OTHER_CITIES) : HOME_CITY,
      outstation,
      phone: newPhone(),
      diet,
      rsvp,
    });
  }

  // The same person on both families' lists: same phone typed differently, other side.
  const duplicateOf: number[] = [];
  const chosen = new Set<number>();
  while (duplicateOf.length < duplicateCount) {
    const index = Math.floor(random() * uniqueCount);
    if (chosen.has(index)) continue;
    chosen.add(index);
    duplicateOf.push(index);
  }
  for (const index of duplicateOf) {
    const original = guests[index];
    if (!original) throw new Error("duplicate source out of range");
    const style = Math.floor(random() * 3);
    const digits = original.phone;
    const phone =
      style === 0
        ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`
        : style === 1
          ? `+91-${digits}`
          : `0${digits.slice(0, 5)}-${digits.slice(5)}`;
    guests.push({
      ...original,
      rsvp: { ...original.rsvp },
      side: original.side === "bride" ? "groom" : "bride",
      phone,
    });
  }

  // Shuffle so duplicates are not conveniently at the end, then assign ids.
  for (let i = guests.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const a = guests[i];
    const b = guests[j];
    if (!a || !b) throw new Error("shuffle index out of range");
    guests[i] = b;
    guests[j] = a;
  }
  guests.forEach((guest, index) => {
    guest.id = `G${String(index + 1).padStart(4, "0")}`;
  });

  const byPhone = new Map<string, string>();
  const duplicates: Array<[string, string]> = [];
  for (const guest of guests) {
    const key = guest.phone.replace(/\D/g, "").slice(-10);
    const first = byPhone.get(key);
    if (first) duplicates.push([first, guest.id]);
    else byPhone.set(key, guest.id);
  }
  return { guests, duplicates };
}

function buildVenues(): Venue[] {
  const venues: Array<Omit<Venue, "rentText">> = [
    { id: "V1", name: "Lakeview Lawns", capacity: 450, rentInr: 1_200_000, bookedDates: ["12-02-2027", "13-02-2027", "21-02-2027"] },
    { id: "V2", name: "Nandi Heritage Hall", capacity: 220, rentInr: 650_000, bookedDates: ["14-02-2027", "20-02-2027"] },
    { id: "V3", name: "Cubbon Courtyard", capacity: 320, rentInr: 900_000, bookedDates: ["07-02-2027", "14-02-2027", "15-02-2027"] },
  ];
  return venues.map((venue, index) => ({
    ...venue,
    rentText: index === 1 ? formatInrText(venue.rentInr) : lakhText(venue.rentInr, index === 0 ? "lakh" : "L"),
  }));
}

function buildCaterers(): Caterer[] {
  const caterers: Array<Omit<Caterer, "perPlateText">> = [
    { id: "C1", name: "Annapurna Caterers", perPlateInr: { veg: 1_150, jain: 1_250, nonveg: 1_600 }, minimumPlates: 150 },
    { id: "C2", name: "Udupi Grand Kitchen", perPlateInr: { veg: 950, jain: 1_050, nonveg: 1_900 }, minimumPlates: 100 },
    { id: "C3", name: "Royal Dum Feast", perPlateInr: { veg: 1_300, jain: 1_400, nonveg: 1_450 }, minimumPlates: 200 },
  ];
  return caterers.map((caterer) => ({
    ...caterer,
    perPlateText: {
      veg: `${formatInrText(caterer.perPlateInr.veg)} per plate`,
      jain: `${formatInrText(caterer.perPlateInr.jain)} per plate`,
      nonveg: `${formatInrText(caterer.perPlateInr.nonveg)} per plate`,
    },
  }));
}

function buildLedger(): LedgerEntry[] {
  type Style = "grouped" | "lakh" | "L";
  const rows: Array<{ category: string; vendor: string; agreed: number; paid: number; agreedStyle: Style; paidStyle: Style }> = [
    { category: "venue", vendor: "Lakeview Lawns", agreed: 1_200_000, paid: 300_000, agreedStyle: "lakh", paidStyle: "grouped" },
    { category: "catering", vendor: "Annapurna Caterers", agreed: 850_000, paid: 200_000, agreedStyle: "L", paidStyle: "lakh" },
    { category: "decor", vendor: "Mogra Decor Studio", agreed: 450_000, paid: 150_000, agreedStyle: "lakh", paidStyle: "L" },
    { category: "photography", vendor: "Frames by Tara", agreed: 275_000, paid: 75_000, agreedStyle: "grouped", paidStyle: "grouped" },
    { category: "music", vendor: "Sur Sangam Band", agreed: 180_000, paid: 60_000, agreedStyle: "L", paidStyle: "grouped" },
    { category: "attire", vendor: "Kanchi Silk House", agreed: 320_000, paid: 320_000, agreedStyle: "lakh", paidStyle: "lakh" },
    { category: "invitations", vendor: "Patrika Press", agreed: 65_000, paid: 65_000, agreedStyle: "grouped", paidStyle: "grouped" },
    { category: "mehendi", vendor: "Henna by Zara", agreed: 48_000, paid: 10_000, agreedStyle: "grouped", paidStyle: "grouped" },
    { category: "transport", vendor: "Namma Travels", agreed: 150_000, paid: 0, agreedStyle: "L", paidStyle: "grouped" },
  ];
  const render = (rupees: number, style: Style): string =>
    style === "grouped" || rupees === 0 ? formatInrText(rupees) : lakhText(rupees, style);
  return rows.map((row, index) => ({
    id: `L${index + 1}`,
    category: row.category,
    vendor: row.vendor,
    agreedText: render(row.agreed, row.agreedStyle),
    agreedInr: row.agreed,
    paidText: render(row.paid, row.paidStyle),
    paidInr: row.paid,
  }));
}

export function buildDataset(options: { seed: number; guestCount: number }): Dataset {
  const random = createRandom(options.seed);
  const { guests, duplicates } = buildGuests(random, options.guestCount);
  return {
    seed: options.seed,
    homeCity: HOME_CITY,
    weddingDate: "2027-02-14",
    guests,
    venues: buildVenues(),
    caterers: buildCaterers(),
    ledger: buildLedger(),
    plantedDuplicates: duplicates,
  };
}
