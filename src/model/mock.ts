/**
 * A scripted stand-in for the model so the demo, the benchmark and the tests run
 * offline. It is one fixed policy for both agent versions: it looks at the tools
 * it was offered and at the tool results so far, like a model would, and it has
 * no idea which version of the harness it is talking to. Every difference it
 * shows between v1 and v2 therefore comes from the tools and the harness.
 *
 * It is not a language model. Token counts are chars/4 estimates and latency is
 * near zero, so nothing measured against it belongs in a write-up.
 */
import { extractNumbers, formatINR } from "../money.ts";
import { ACCOMMODATION_BUDGET_INR, GUESTS_PER_ROOM, OVERALL_BUDGET_INR, ROOM_RATE_INR, TASKS } from "../tasks.ts";
import { estimateRequestTokens } from "../tokens.ts";
import type { ToolArgs } from "../tools/types.ts";
import type { ChatMessage, ChatRequest, ChatResponse, ModelClient, ToolSchema } from "./types.ts";

interface ToolResultView {
  name: string;
  args: ToolArgs;
  ok: boolean;
  data: unknown;
}

interface PlannedCall {
  name: string;
  args: ToolArgs;
}

type Action = { calls: PlannedCall[] } | { say: string };

interface ScriptContext {
  tools: Map<string, ToolSchema>;
  results: ToolResultView[];
  /** Final answers from earlier turns of this conversation, oldest first. */
  priorAnswers: string[];
}

type Script = (context: ScriptContext) => Action;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function sameArgs(a: ToolArgs, b: ToolArgs): boolean {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  return keysA.length === keysB.length && keysA.every((key, index) => key === keysB[index] && a[key] === b[key]);
}

function findResult(context: ScriptContext, name: string, args?: ToolArgs): ToolResultView | undefined {
  return context.results.find((result) => result.ok && result.name === name && (!args || sameArgs(result.args, args)));
}

/** The capture group from the latest earlier answer that matches, so a figure is never taken from an unrelated answer. */
function recall(context: ScriptContext, pattern: RegExp): number | undefined {
  const found = context.priorAnswers.map((answer) => pattern.exec(answer)?.[1]).findLast((value) => value !== undefined);
  return found === undefined ? undefined : extractNumbers(found)[0];
}

const call = (name: string, args: ToolArgs = {}): Action => ({ calls: [{ name, args }] });
const say = (text: string): Action => ({ say: text });
const num = (value: unknown): number => (typeof value === "number" ? value : Number.NaN);

/* ---------------------------- reusable sub-plans --------------------------- */

interface Headcount {
  total: number;
  groups: Record<string, number>;
}

/** Gets a headcount (optionally by diet) with count_guests when offered, else by reading search_guests rows. */
function headcount(context: ScriptContext, filters: ToolArgs, byDiet: boolean): Headcount | Action {
  if (context.tools.has("count_guests")) {
    const args = byDiet ? { ...filters, group_by: "diet" } : filters;
    const result = findResult(context, "count_guests", args);
    if (!result) return call("count_guests", args);
    const data = isObject(result.data) ? result.data : {};
    const groups: Record<string, number> = {};
    if (isObject(data.groups)) for (const [key, value] of Object.entries(data.groups)) groups[key] = num(value);
    return { total: num(data.total), groups };
  }
  const result = findResult(context, "search_guests", filters);
  if (!result) return call("search_guests", filters);
  const rows = Array.isArray(result.data) ? result.data : [];
  const groups: Record<string, number> = {};
  for (const row of rows) {
    const diet = isObject(row) && typeof row.diet === "string" ? row.diet : "unknown";
    groups[diet] = (groups[diet] ?? 0) + 1;
  }
  return { total: rows.length, groups };
}

const isAction = (value: unknown): value is Action => isObject(value) && ("calls" in value || "say" in value);

interface CatererRates {
  name: string;
  rates: Record<string, number>;
}

function catererRates(context: ScriptContext): CatererRates[] | Action {
  const result = findResult(context, "get_vendor_quotes", { category: "caterer" });
  if (!result) return call("get_vendor_quotes", { category: "caterer" });
  const rows = Array.isArray(result.data) ? result.data : [];
  return rows.filter(isObject).map((row) => {
    const rates: Record<string, number> = {};
    if (isObject(row.per_plate_inr)) {
      for (const [diet, value] of Object.entries(row.per_plate_inr)) rates[diet] = num(value);
    } else if (isObject(row.per_plate)) {
      // Read "₹1,150 per plate" the way a competent model would.
      for (const [diet, value] of Object.entries(row.per_plate)) rates[diet] = Number(String(value).replace(/[^\d]/g, ""));
    }
    return { name: String(row.name), rates };
  });
}

function costExpression(count: Headcount, rates: Record<string, number>): string {
  return ["veg", "jain", "nonveg"].map((diet) => `(${count.groups[diet] ?? 0} * ${rates[diet] ?? 0})`).join(" + ");
}

function calculated(context: ScriptContext, expression: string): number | Action {
  const result = findResult(context, "calculate", { expression });
  if (!result) return call("calculate", { expression });
  return isObject(result.data) ? num(result.data.result) : Number.NaN;
}

interface LedgerTotals {
  agreed: number;
  paid: number;
  due: number;
}

function ledgerTotals(context: ScriptContext): LedgerTotals | Action {
  const result = findResult(context, "ledger_summary");
  if (!result) return call("ledger_summary");
  const data = isObject(result.data) ? result.data : {};
  return {
    agreed: num(data.agreed_total_inr ?? data.agreed_total),
    paid: num(data.paid_total_inr ?? data.paid_total),
    due: num(data.due_total_inr ?? data.due_total),
  };
}

/* --------------------------------- scripts -------------------------------- */

/** Date spellings tried in order when the availability tool rejects one, as a model guessing blind would. */
const DATE_GUESSES = ["2027-02-14", "14 Feb 2027", "14/02/2027", "14-02-2027"] as const;

const SCRIPTS: Record<string, Script[]> = {
  "sangeet-headcount": [
    (context) => {
      const count = headcount(context, { event: "sangeet", rsvp: "confirmed" }, true);
      if (isAction(count)) return count;
      return say(
        `${count.total} guests have confirmed for the sangeet: ${count.groups.veg ?? 0} veg, ` +
          `${count.groups.jain ?? 0} Jain and ${count.groups.nonveg ?? 0} non-veg.`,
      );
    },
  ],

  "venue-check": [
    (context) => {
      const count = headcount(context, { event: "wedding", rsvp: "confirmed" }, false);
      if (isAction(count)) return count;

      const params = context.tools.get("check_venue_availability")?.parameters.properties ?? {};
      let venueArg: ToolArgs;
      let capacity: number | undefined;
      if ("venue" in params) {
        venueArg = { venue: "Lakeview Lawns" };
      } else {
        const quotes = findResult(context, "get_vendor_quotes", { category: "venue" });
        if (!quotes) return call("get_vendor_quotes", { category: "venue" });
        const rows = Array.isArray(quotes.data) ? quotes.data.filter(isObject) : [];
        const venue = rows.find((row) => row.name === "Lakeview Lawns");
        if (!venue) return say("I could not find Lakeview Lawns among the venue quotes.");
        venueArg = { venue_id: String(venue.id) };
        capacity = num(venue.capacity);
      }

      const availability = findResult(context, "check_venue_availability");
      if (!availability) {
        const failures = context.results.filter((result) => result.name === "check_venue_availability" && !result.ok).length;
        const guess = DATE_GUESSES[failures];
        if (!guess) return say("I could not check the venue: the availability tool kept failing for every date format I tried.");
        return call("check_venue_availability", { ...venueArg, date: guess });
      }
      const data = isObject(availability.data) ? availability.data : {};
      capacity ??= num(data.capacity);
      const free = data.available === true;
      const fits = count.total <= capacity;
      return say(
        `Lakeview Lawns is ${free ? "free" : "already booked"} on 14 February 2027. ` +
          `${count.total} guests have confirmed for the wedding and the venue holds ${capacity}, so it ${fits ? "fits" : "does not fit"} everyone.`,
      );
    },
  ],

  "ledger-totals": [
    (context) => {
      const totals = ledgerTotals(context);
      if (isAction(totals)) return totals;
      return say(
        `Committed so far: ${formatINR(totals.agreed)}. Paid: ${formatINR(totals.paid)}. Still due: ${formatINR(totals.due)}.`,
      );
    },
  ],

  "catering-cost": [
    (context) => {
      const count = headcount(context, { event: "reception", rsvp: "confirmed" }, true);
      if (isAction(count)) return count;
      const caterers = catererRates(context);
      if (isAction(caterers)) return caterers;
      const annapurna = caterers.find((caterer) => caterer.name === "Annapurna Caterers");
      if (!annapurna) return say("I could not find a quote from Annapurna Caterers.");
      const total = calculated(context, costExpression(count, annapurna.rates));
      if (isAction(total)) return total;
      return say(`Reception dinner with Annapurna Caterers for ${count.total} confirmed guests comes to ${formatINR(total)}.`);
    },
  ],

  duplicates: [
    (context) => {
      const result = findResult(context, "find_duplicate_guests");
      if (!result) return call("find_duplicate_guests");
      const count = Array.isArray(result.data) ? result.data.length : isObject(result.data) ? num(result.data.duplicate_count) : Number.NaN;
      return say(`${count} guests have been entered twice, once on each family's list.`);
    },
  ],

  "hotel-rooms": [
    (context) => {
      const count = headcount(context, { event: "wedding", rsvp: "confirmed", outstation: true }, false);
      if (isAction(count)) return count;
      return say(`${count.total} outstation guests have confirmed for the wedding.`);
    },
    (context) => {
      const guests = recall(context, /(\d+) outstation guests have confirmed/);
      if (guests === undefined) return say("I do not have the outstation headcount from earlier in this conversation.");
      const rooms = Math.ceil(guests / GUESTS_PER_ROOM);
      const cost = calculated(context, `${rooms} * ${ROOM_RATE_INR}`);
      if (isAction(cost)) return cost;
      return say(`That is ${rooms} rooms, and one night costs ${formatINR(cost)}.`);
    },
    (context) => {
      const cost = recall(context, /one night costs (₹[\d,]+)/);
      if (cost === undefined) return say("I do not have the room cost from earlier in this conversation.");
      const left = calculated(context, `${ACCOMMODATION_BUDGET_INR} - ${cost}`);
      if (isAction(left)) return left;
      return left >= 0
        ? say(`Yes, 4.5 lakh is enough. After one night you have ${formatINR(left)} left over.`)
        : say(`No. One night is ${formatINR(Math.abs(left))} over the 4.5 lakh budget.`);
    },
  ],

  "cheapest-caterer": [
    (context) => {
      const count = headcount(context, { event: "wedding", rsvp: "confirmed" }, true);
      if (isAction(count)) return count;
      const caterers = catererRates(context);
      if (isAction(caterers)) return caterers;
      const pending: PlannedCall[] = [];
      const totals: Array<{ name: string; total: number }> = [];
      for (const caterer of caterers) {
        const expression = costExpression(count, caterer.rates);
        const result = findResult(context, "calculate", { expression });
        if (!result) pending.push({ name: "calculate", args: { expression } });
        else totals.push({ name: caterer.name, total: isObject(result.data) ? num(result.data.result) : Number.NaN });
      }
      // All three sums are independent, so ask for them in one step.
      if (pending.length > 0) return { calls: pending };
      totals.sort((a, b) => a.total - b.total);
      const best = totals[0];
      if (!best) return say("There are no caterer quotes to compare.");
      return say(`${best.name} is cheapest for the wedding dinner at ${formatINR(best.total)} for ${count.total} confirmed guests.`);
    },
  ],

  "budget-check": [
    (context) => {
      const totals = ledgerTotals(context);
      if (isAction(totals)) return totals;
      const left = calculated(context, `${OVERALL_BUDGET_INR} - ${totals.agreed}`);
      if (isAction(left)) return left;
      return say(`You have committed ${formatINR(totals.agreed)} of the 45 lakh budget, which leaves ${formatINR(left)}.`);
    },
  ],
};

const SCRIPT_BY_PROMPT = new Map<string, Script>();
for (const task of TASKS) {
  task.turns.forEach((turn, index) => {
    const script = SCRIPTS[task.id]?.[index];
    if (script) SCRIPT_BY_PROMPT.set(turn.prompt, script);
  });
}

const FALLBACK_TEXT =
  "I am the scripted mock model, so I can only answer the sample questions shown in this demo. " +
  "Set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY to talk to a real model.";

function buildContext(request: ChatRequest): { prompt: string; context: ScriptContext } {
  const messages = request.messages;
  let lastUserIndex = -1;
  messages.forEach((message, index) => {
    if (message.role === "user") lastUserIndex = index;
  });
  const lastUser = messages[lastUserIndex];
  const prompt = lastUser?.role === "user" ? lastUser.content : "";

  const argsByCallId = new Map<string, ToolArgs>();
  const results: ToolResultView[] = [];
  for (const message of messages.slice(lastUserIndex + 1)) {
    if (message.role === "assistant") {
      for (const toolCall of message.toolCalls) {
        const parsed = parseJson(toolCall.arguments);
        argsByCallId.set(toolCall.id, isObject(parsed) ? parsed : {});
      }
    } else if (message.role === "tool") {
      const data = parseJson(message.content);
      results.push({
        name: message.name,
        args: argsByCallId.get(message.toolCallId) ?? {},
        ok: !(isObject(data) && "error" in data) && data !== undefined,
        data,
      });
    }
  }

  const priorAnswers = messages
    .slice(0, Math.max(lastUserIndex, 0))
    .filter((message): message is Extract<ChatMessage, { role: "assistant" }> => message.role === "assistant")
    .filter((message) => message.toolCalls.length === 0)
    .map((message) => message.content);

  return { prompt, context: { tools: new Map(request.tools.map((tool) => [tool.name, tool])), results, priorAnswers } };
}

export class MockModelClient implements ModelClient {
  readonly model = "mock-scripted";
  readonly provider = "mock";
  readonly isMock = true;
  #responses = 0;

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const { prompt, context } = buildContext(request);
    const script = SCRIPT_BY_PROMPT.get(prompt.trim());
    const action: Action = script ? script(context) : say(FALLBACK_TEXT);
    this.#responses += 1;
    const responseId = `mock-${this.#responses}`;

    const message: ChatResponse["message"] =
      "say" in action
        ? { role: "assistant", content: action.say, toolCalls: [] }
        : {
            role: "assistant",
            content: "",
            toolCalls: action.calls.map((planned, index) => ({
              id: `${responseId}-call-${index + 1}`,
              name: planned.name,
              arguments: JSON.stringify(planned.args),
            })),
          };
    const outputChars = message.content.length + message.toolCalls.reduce((sum, toolCall) => sum + toolCall.name.length + toolCall.arguments.length, 0);

    return {
      id: responseId,
      model: this.model,
      message,
      finishReason: message.toolCalls.length > 0 ? "tool_calls" : "stop",
      usage: { inputTokens: estimateRequestTokens(request.messages, request.tools), outputTokens: Math.ceil(outputChars / 4), estimated: true },
      retries: 0,
    };
  }
}
