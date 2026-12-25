---
title: "My wedding agent got 0 of 30 answers right, and almost every span was green"
published: false
tags: devchallenge, sentrychallenge, ai, typescript
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)*

I asked my wedding planning agent how much we had committed to vendors so far.

In one of three benchmark runs it called its ledger tool, got numbers back, and answered in a confident voice: "We have committed to vendors a total of ₹38,80,315.50 so far. Out of this, ₹51,00,067 has already been paid, and ₹-1,21,975.20 is still due."

The real figure, added up from the same ledger, is ₹35,38,000. The agent's total was off by ₹3,42,315.50, and it said we had paid more than we had committed.

Nothing failed. No exception, no red span, no retry. The run finished in 3.46 s and every span in the trace was green. The trace put the tool's arguments and its result next to each other, and the result could not possibly be right.

![A Sentry trace of the first agent with every span green and the ledger_summary tool output open](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-06-ledger-summary-output.jpg)
*Every span is green. The tool output on the right is the wrong number.*

That was the first of five problems the traces showed me in this agent. This post goes through all five, with what each one cost and what fixed it.

## What I Built

**Shaadi Desk** is an agent that answers planning questions for one Indian wedding. "Shaadi" is Hindi for wedding. Anyone who has been near one knows the spreadsheet: a few hundred guests across four events, two families with their own lists, vendors who quote on WhatsApp in whatever format they like.

It answers questions like these:

- How many guests have confirmed for the sangeet, split by veg, Jain and non-veg?
- Is Lakeview Lawns free on 14 February 2027, and can it hold everyone who has confirmed?
- What will dinner at the reception cost with Annapurna Caterers?
- What have we committed to vendors, how much is paid, and how much is still due?
- Both families sent their own lists. How many guests were entered twice?

**The data** is synthetic and generated from a seed, so every run sees the same wedding: 240 guests, four events (mehendi, sangeet, wedding, reception), three venues, three caterers and a nine-line payments ledger. Amounts are stored the way vendors write them: `12 lakh`, `4.5 L`, `₹3,00,000`. For readers outside India, one lakh is 1,00,000, which is one hundred thousand.

**The model** is `meta-llama/llama-3.3-70b-instruct`, an open-weight model, served by OpenRouter through its OpenAI-compatible endpoint. The endpoint, model and key are environment variables, so the same code runs against a local Ollama.

**The harness** is mine: about 500 lines of TypeScript in one file, no agent framework and no model SDK. It builds the request, calls the endpoint with `fetch`, runs whatever tools the model asks for, and loops until the model answers or a step limit is reached.

**The tools:** `search_guests`, `count_guests`, `get_vendor_quotes`, `check_venue_availability`, `ledger_summary`, `find_duplicate_guests` and `calculate`.

**Two versions.** The repository contains the agent twice, selected by one flag:

- `shaadi-desk-v1` is the first version I wrote, bugs included.
- `shaadi-desk-v2` is the version after the fixes described below.

I kept v1 runnable on purpose. Both versions send exactly the same spans, so anyone can run both and see the same traces I am describing, and I can compare them in Sentry by filtering on the agent name instead of trusting my memory of how bad it used to be.

**How I measured.** Eight fixed tasks, ten turns in total (one task is a three-turn conversation). The correct answer to each is computed in code straight from the dataset, never by a model and never through the agent's own tools. A turn counts as correct only if the expected numbers appear in the answer. Each version ran the full set three times.

**Which run the numbers come from.** Totals are sums over all three runs, 30 turns per version. When I quote a single answer or trace, it is from run 2 unless I say otherwise. Run 2 is also v2's best run, so I describe v2's failures from runs 1 and 3.

## Demo

![A short clip of the replay page: totals, then three tasks with v1 next to v2](https://shaadi-desk.abhishekbr.workers.dev/shots/demo-replay.gif)

Replay every run step by step: https://shaadi-desk.abhishekbr.workers.dev/replay. It shows each model call and tool call of v1 next to v2 for every task, from the real benchmark run.

The clip shows the replay page, which draws v1 and v2 side by side as span waterfalls for every task. The demo page is a preview of the steps; the Sentry screenshots below are the evidence.

Try it in your browser, no account needed: https://shaadi-desk.abhishekbr.workers.dev. It runs on a scripted stand-in model, so its numbers are not results.

To run it yourself, with no keys and no account, on a scripted stand-in model:

```bash
git clone https://github.com/Abhishek-B-R/hack-sentry-tracing.git
cd hack-sentry-tracing
npm start
```

## Code

https://github.com/Abhishek-B-R/hack-sentry-tracing

The parts this post talks about:

- `src/agent.ts`: the loop, and the short table of what differs between v1 and v2
- `src/tracing.ts`: every span attribute, in one file
- `src/tools/`: both versions of each tool
- `src/tasks.ts`: the tasks and the code that computes the right answers

## How I Traced My Agent with Sentry

I used `@sentry/node` 11.29.0. The SDK instruments popular model SDKs by itself, but I am not using one: my loop talks to the endpoint with plain `fetch`. So I created every agent span by hand, following Sentry's manual instrumentation guide. I am glad I did, because it forced me to decide what each span should say.

Setup is a few lines:

```ts
Sentry.init({
  dsn: config.sentryDsn,
  environment: config.sentryEnvironment,
  tracesSampler,
  // Never attach sentry-trace or baggage headers to requests going to the model provider.
  tracePropagationTargets: [],
});
```

`tracesSampler` keeps every agent run. Sentry decides sampling once, at the root of a trace, so sampling at 10% would mean losing 90% of the failures whole.

One user turn becomes one tree of spans:

```plaintext
invoke_agent shaadi-desk-v1            one user turn
  chat <model>                         one model request
    POST <provider>                    the HTTP call (added by the SDK)
  execute_tool search_guests           one tool run
  chat <model>
  execute_tool check_venue_availability
  ...
```

Model calls and tool calls are siblings, not nested. The model span ends before the tool starts, so model latency and tool latency are separate numbers.

![A full v1 trace in Sentry: one invoke_agent span with chat and execute_tool children](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-02-v1-trace.jpg)
*One v1 turn: the agent span, two model calls and three tool calls.*

**Model calls.** Each `gen_ai.chat` span carries the requested model, the model that actually answered, the provider, and the token usage the endpoint reported:

```ts
"gen_ai.usage.input_tokens": usage.inputTokens,
"gen_ai.usage.output_tokens": usage.outputTokens,
"gen_ai.usage.total_tokens": usage.inputTokens + usage.outputTokens,
```

It also carries the system prompt, the tool definitions, the messages sent and the reply, as JSON strings in the `{role, parts}` shape Sentry reads. A tool request and its result share an id, so Sentry can pair them up.

![A gen_ai.chat span in Sentry showing model, tokens, cost and context use](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-03-chat-span.jpg)
*One model call: 20K tokens in, 38 out, and the cost Sentry worked out.*

**Cost.** I set no prices. Sentry priced the model itself from its token counts, so every cost figure in this post is Sentry's estimate, not my provider's bill.

**Tool calls.** Each `gen_ai.execute_tool` span has the tool name, the arguments the model sent and the result it got back. A tool that fails gets an error status, which is what makes it show up in the Tools dashboard:

```ts
if (outcome.error) span.setStatus({ code: SPAN_STATUS_ERROR, message: "internal_error" });
```

**Conversations.** Each chat session calls `Sentry.setConversationId(session.id)` before its first span starts. The turns of one chat are separate traces, but they share the conversation id, so Sentry's Conversations view shows them as one transcript.

**Three things I added that the standard attributes do not cover.** These turned out to matter more than anything else.

1. *What the input tokens are made of.* Sentry tells me a model call used 9,000 input tokens. It cannot know why. So every chat span also records the split by source:

   ```plaintext
   agent.context.size.system
   agent.context.size.tool_definitions
   agent.context.size.user
   agent.context.size.assistant
   agent.context.size.tool_results_current    tool output from this turn
   agent.context.size.tool_results_stale      tool output from earlier turns, sent again
   ```

   The split is done by character share and scaled to the real token count from the endpoint, so the six numbers add up to `gen_ai.usage.input_tokens`.

   One catch, told in full under "What I did not expect" below: under their first names these attributes never reached Sentry. The splits quoted below come from the benchmark results file, where the harness records the same figures. The screenshot of them in Sentry is from a trace sent after I renamed them.

2. *What the model was told when a tool failed.* `gen_ai.tool.call.result` holds exactly the text handed back to the model. A second attribute, `agent.tool.error_message`, holds what actually went wrong. I assumed those would always be the same thing.

3. *Whether the answer was right.* For benchmark runs the agent span gets `eval.correct`, `eval.expected` and `eval.detail`. That makes "show me the runs that were wrong and had no errors" a search in Sentry.

## What the Traces Showed

### 1. How the agent performs

The same ten turns, three runs each, on `meta-llama/llama-3.3-70b-instruct`:

| Total over all turns | v1 | v2 | Change |
|---|---|---|---|
| Correct turns | 1 of 30 (0 when read by hand, see below) | 24 of 30 | |
| Model calls | 77 | 79 | +2.6% |
| Tool calls | 51 | 58 | +13.7% |
| Tool errors | 8 | 3 | -62.5% |
| Latency | 122.71 s | 87.05 s | -29.1% |
| Time inside tools | 817 ms | 8.1 ms | -99.0% |
| Input tokens | 894,501 | 138,572 | -84.5% |
| Output tokens | 2,301 | 2,416 | +5.0% |
| Cost (Sentry's estimate) | $0.47 | $0.077 | -83.5% |

Run by run, v1 was correct on 1, 0 and 0 turns out of 10, and v2 on 7, 10 and 7.

The one turn v1 "passed" should not have. In run 1 it priced the reception dinner at ₹2,21,400. The right answer is ₹2,20,300. My checker allows 0.5% of rounding on money, and this wrong sum, built from guest counts the model made up, slipped inside it. Read by hand, v1 scored zero.

The full per-turn table, with every answer, is on the replay page: https://shaadi-desk.abhishekbr.workers.dev/replay.

![The AI Agents Overview dashboard for the benchmark window](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-04-agents-overview.jpg)
*The whole benchmark in the AI Agents Overview dashboard: 1,037,790 tokens across both versions.*

![The traces table on the AI Agents Overview dashboard with v1 and v2 rows](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-04b-agents-traces-table.jpg)
*The same dashboard, lower down. The v1 rows are the ones with five and six figure token counts.*


Where the time goes: almost all of it is the model. Across the v1 runs, time inside tools was 817 ms out of 122.71 s, under 1%.

### 2. What went wrong

#### The ledger tool was wrong and green

This is the run from the top of the post. In Sentry, 29 of v1's 30 agent spans have `eval.correct` false, across all eight tasks, and not one of those 29 has an error status.

Opening the run 2 ledger trace, the `ledger_summary` span says:

- arguments: `{}`
- result: `{"entries": 9, "agreed_total": 388031.5, "paid_total": 510006.7, "due_total": -121975.20000000001}`
- status: ok


The paid total was larger than the committed total, so the tool was telling me we had overpaid our vendors. The model did not question it.

Then it added a mistake of its own. The tool said ₹3,88,031.50 committed and the answer said ₹38,80,315.50. The tool said ₹5,10,006.70 paid and the answer said ₹51,00,067. Both came out ten times too big, which dragged the total close enough to the real one to look believable. Without the raw result on the span I would have blamed the tool for the whole error, or missed it.

In runs 1 and 3, v1 did not call the tool at all for this question. It replied "Your input is incomplete. Please provide further details or specify the task you need help with."

The cause was one line. The ledger stores amounts as vendors wrote them, and v1 read them like this:

```ts
export function parseAmountNaive(text: string): number {
  const value = parseFloat(text.replace(/[₹,]/g, "").trim());
  return Number.isNaN(value) ? 0 : value;
}
```

`parseFloat("12 lakh")` is `12`. It does not throw and it does not return `NaN`. It reads the digits, stops at the space and is satisfied. So `₹3,00,000` came through correctly, and the ₹12 lakh venue was added to the total as twelve rupees. Six of the nine agreed amounts were written in lakh, including the four largest, so the biggest bookings were exactly the ones that vanished.

No amount of looking at latency or token charts would have found this. What found it was having the tool's input and output on the span, next to a grade that said the answer was wrong.

#### One failed tool call, and the model never learned why

The venue question in run 2 went like this:

![The v1 venue-check trace with the failed check_venue_availability span open, showing invalid_date](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-07-v1-venue-check-failed-call.jpg)
*The failed call. The model sent "14 February 2027" and the tool wanted DD-MM-YYYY.*

The model called `check_venue_availability` with `{"date":"14 February 2027","venue_id":"V1"}`. It failed. The model never tried another date format. It moved on to search the guest list and answered that the confirmed count was 100 (it is 167) and that Lakeview Lawns could hold everyone. It did not say whether the venue was free, which was the question.

Run 1 was the same failure, and the answer at least admitted it: "The function call to check the availability of Lakeview Lawns on 14 February 2027 failed." Run 3 made no tool call at all. The model typed the call out as its answer, `check_venue_availability({"venue_id": "V1", "date": "14 February 2027"})`, and stopped.

Why did it not just fix the date? The failed span answers that. It has both attributes I mentioned earlier:

- `agent.tool.error_message`: `Date "14 February 2027" is not DD-MM-YYYY`
- `gen_ai.tool.call.result`: `{"error":"Tool call failed"}`

![Attributes of the failed tool span: agent.tool.error_message and error.type](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-08-failed-call-attributes.jpg)
*The real reason is on the span. The model never saw it.*

The tool knew exactly what was wrong. My harness caught the error and handed the model a generic sentence instead:

```ts
const content = this.#policy.descriptiveErrors
  ? JSON.stringify({ error: failure.code, message: failure.message })
  : JSON.stringify({ error: GENERIC_TOOL_ERROR });   // "Tool call failed"
```

On top of that, the tool wanted `DD-MM-YYYY` because that is how the venue's booking sheet stores dates, and the tool's schema described the argument only as "Date to check". The model was asked to guess a format and then told nothing about its guess. Both halves are my fault.

Across the v1 runs `check_venue_availability` was called twice and errored twice.


#### A headcount cost 16,378 input tokens

To answer "how many guests have confirmed for the sangeet", v1 called `search_guests`, which returned every matching guest with every field, as pretty-printed JSON. The tool span shows the size: `agent.tool.result_chars` is 41,272.

The turn took two model calls: 1,385 input tokens to ask for the guest list, then 14,993 for the call that read it. The context ledger for that second call, from the results file:

| Source | Tokens |
|---|---|
| System prompt | 445 |
| Tool definitions | 686 |
| User and assistant messages | 48 |
| Tool results | 13,814 |

![A v1 chat span with the agent.context.size attributes: system 445, tool definitions 686, tool results 13814](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-10-context-size-attributes.jpg)
*The context ledger on the span, from a trace sent after I renamed the attributes.*

92% of that call was guest rows, sent so the model could count them. It counted wrong, identically, in all three runs: 76 confirmed (it is 115), 34 veg (58), 8 Jain (15) and 34 non-veg (42). A model counting hundreds of JSON rows by eye is not reliable, and that is the second cost of this design.

#### Every later turn paid for the first one again

One task is a three-turn conversation: how many outstation guests have confirmed, how many hotel rooms is that, does it fit the budget. Only the first turn needs the guest list. Turns two and three are arithmetic.

In Sentry's Conversations view, v1's three turns look like this:

![The v1 hotel rooms conversation in Sentry, three turns, 37K tokens](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-11-v1-hotel-rooms-conversation.jpg)
*v1, three turns, 37K tokens, three wrong answers.*

Input tokens by turn: 8,449, then 14,327, then 14,500. The answers were wrong all the way down: 50 guests (it is 51), then "1 room and one night costs ₹6,500" (26 rooms, ₹1,69,000), then ₹4,43,500 left over (₹2,81,000).

Turn three is one subtraction. The context ledger says 5,934 of the 7,231 input tokens on its first model call were `tool_results_stale`: the guest list from turn one, re-sent because my loop kept the whole history and never looked at what was in it.

This is the finding I would not have made from a single trace. Each turn, looked at alone, is a normal-sized trace. It is only when the turns sit next to each other as one conversation that the pattern shows.

#### A guest search that took 50 ms

In the v1 spans, the 16 successful `search_guests` calls averaged 51 ms. For an in-memory filter over 240 rows that is absurd.

The cause: v1 annotates every row with a "possible duplicate" marker, and to do that it re-ran a pairwise comparison of the whole guest list on every search. 240 guests is 57,360 comparisons, each one normalising two phone numbers and computing an edit distance between two names.

I want to be honest about the scale here. Next to model calls with a median of about 1.4 s, this was not what made the agent slow. All tool time together was 0.7% of v1's total latency. I fixed it because the span made it obvious and the fix was small, not because it was the bottleneck.

#### What I did not expect

Some of my attributes never showed up in Sentry. I had first named the six context attributes `agent.context.tokens.*`. After the benchmark they were missing from every span, and so were two run totals. Everything else under `agent.*` was there. What the missing ones had in common was the word "tokens" in the name. I renamed them to `agent.context.size.*`, sent one more trace, and they arrived. I have not found out where they were dropped. I never got an error or a warning for it, which is a little funny in a post about silent failures.

### 3. How I fixed it

Each fix is small. What matters is that each one maps to a span that showed the problem.

| Problem the trace showed | Fix in v2 |
|---|---|
| Ledger totals wrong, status ok | A rupee parser that understands lakh, crore, L, Cr and k. If a ledger row cannot be read, the tool now fails loudly instead of counting it as zero. |
| Model gave up on a tool without knowing why it failed | Tool errors reach the model with a code and a message that says what to change. The date argument is documented as `YYYY-MM-DD` and common spellings are accepted. |
| A repeated failing call could run until the step limit | A loop guard: the same call failing twice is not executed a third time, and the run stops after two blocked calls. This is a precaution: it never triggered in this benchmark. |
| Guest rows used as a counting mechanism | A `count_guests` tool that returns numbers. `search_guests` now takes `fields` and `limit` and reports the total match count. |
| Old tool results re-sent on every turn | Tool results from earlier turns are replaced with a one-line stub that says how to get them again. |
| Whitespace and a vendor catalog in every request | Compact JSON for tool results. The catalog left the system prompt and is fetched by a tool when needed. |
| Quadratic duplicate scan on every search | One pass with a map keyed by normalised phone number, computed once. |

The new parser, for the record:

```ts
export function parseAmountINR(text: string): number {
  const cleaned = text.toLowerCase().replace(/₹|rs\.?|inr/g, " ").replace(/,/g, "").trim();
  const match = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})?\\b`).exec(cleaned);
  if (!match || match[1] === undefined) throw new AmountParseError(`Cannot read "${text}" as a rupee amount`);
  if (!HARMLESS_SUFFIX.test(cleaned.slice(match[0].length).trim())) {
    // "12-13 lakh" or "1 lakh 50 thousand": reading only the first number would be quietly wrong.
    throw new AmountParseError(`Cannot read all of "${text}" as one rupee amount`);
  }
  const multiplier = match[2] ? UNIT_MULTIPLIERS[match[2]] : 1;
  if (multiplier === undefined) throw new AmountParseError(`Unknown unit in "${text}"`);
  return Math.round(Number(match[1]) * multiplier);
}
```

And then I ran the same ten turns again. The same search for agent spans with `eval.correct` false, which returned 29 runs for v1, returned 6 for v2.

The venue question in v2 sent `2027-02-14` on the first try and was correct in all three runs:

![The v2 venue-check trace in Sentry with count_guests and check_venue_availability both succeeding](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-12-v2-venue-check-trace.jpg)
*v2 on the same question: two small tool calls, no error.*

The three-turn conversation in v2, run 2, input tokens by turn: 3,551, 5,649, 3,975, with all three answers correct. `tool_results_stale` on the first model call of turn three: 17.

![The v2 hotel rooms conversation in Sentry, three turns, 13K tokens](https://shaadi-desk.abhishekbr.workers.dev/shots/shot-13-v2-hotel-rooms-conversation.jpg)
*v2, same three turns, 13K tokens.*

**What the fixes did not fix.** v2 got six turns wrong, three in run 1 and the same three in run 3. Every one of those traces is green.

*Hotel rooms, turns two and three (four of the six).* The model sent `calculate` the expression `51 / 2 * 6500` and got 165750. It then told me "That's 25.5 rooms, so 26 rooms, and one night will cost ₹1,65,750". It rounded the rooms up in the sentence and not in the sum: 26 rooms cost ₹1,69,000. Turn three subtracted the wrong figure from the budget and reported ₹2,84,250 left over instead of ₹2,81,000. The calculator did exactly what it was asked, so only reading the arguments shows the mistake. In run 2 the model split the work into `51 / 2` and then `26 * 6500`, and got it right. Temperature was 0 in all three.

*Cheapest caterer (the other two).* The model called `count_guests` with `{"event":"wedding","group_by":"diet"}` and no `rsvp` filter. It got 240, everyone invited, where 167 had confirmed, and quoted Annapurna Caterers at ₹3,26,000 instead of ₹2,25,500. Right caterer, wrong headcount. In run 2 it passed `"rsvp": "confirmed"`. My new tool makes that filter optional, so the wrong call is a valid call.

Also: v2 still sometimes sent `null` as a tool's arguments (all three of its tool errors). It recovered every time, but the new error message is doing that work, not the model. The longer v2 tool definitions make small tasks cost more than in v1: the run 2 ledger question took 3,620 input tokens against 2,808. And ten turns, one model and one seed is a small sample, checked by a grader I have already shown can pass a wrong number.

## Traces and Screenshots

Every screenshot is inline above, next to the claim it supports. This is the index, so each one can be checked against the run it came from on the replay page.

| Screenshot | What it shows | Section |
|---|---|---|
| v1 ledger trace, `ledger_summary` open | Every span green, tool result already wrong | Intro |
| Full v1 trace | `invoke_agent` root with `chat` and `execute_tool` children | How I traced |
| One `chat` span | Model, input and output tokens, Sentry's cost estimate | How I traced |
| AI Agents Overview, two views | Both agents over the benchmark window, 1,037,790 tokens | What the Traces Showed, 1 |
| v1 venue trace, failed tool span open | `check_venue_availability` with status error | Problem 2 |
| Attributes of that failed span | `error.type` and `agent.tool.error_message` next to what the model was told | Problem 2 |
| v1 `chat` span after `search_guests` | The six `agent.context.size.*` attributes | Problem 3 |
| Conversations, v1 `hotel-rooms` | Three turns, 37K tokens | Problem 4 |
| v2 venue trace | Two small tool calls, no error | How I fixed it |
| Conversations, v2 `hotel-rooms` | The same three turns, 13K tokens | How I fixed it |

How to find the same traces in Sentry:

- Every benchmark task is one conversation, with an id like `bench-my089wp5-v1-venue-check-r2` (version, task, run). Searching `gen_ai.conversation.id:*v1-venue-check-r2*` in Explore > Traces opens that run.
- Wrong answers with no error: `gen_ai.operation.name:invoke_agent gen_ai.agent.name:shaadi-desk-v1 eval.correct:false`. Swap in `shaadi-desk-v2` for the second version.
- The replay page shows the same runs step by step, with the same conversation ids at the bottom of each column.



## Bonus

**Conversations.** Each chat session and each benchmark task is one conversation, set with `Sentry.setConversationId` before any span starts, with the user set through `Sentry.setUser`. That view is what exposed the turn-over-turn growth: turn three of a three-turn chat was paying 5,934 tokens for a guest list it did not need. A single trace cannot show that, because each turn is its own trace.

**Broken tool calls.** 8 tool errors across the v1 runs, 3 in v2. The useful part was not the count. It was recording, on the same span, both the real error and the text the model was shown, and seeing that they were different. Both versions saw `null` sent as arguments. v1 was told "Tool call failed" and did not retry. v2 was told "Tool arguments must be a JSON object." and retried correctly all three times. The model was being kept in the dark by my own error handling.

**Wasted tokens.** Input tokens went from 894,501 to 138,572 over the same turns (-84.5%). The context ledger is what made this actionable: it turned "this call used a lot of tokens" into "92% of this call is guest rows" and "5,934 tokens of this call are leftovers from two turns ago". The worst single model call was 55,837 input tokens, in the `catering-cost` task.

One more thing I took from this. The two bugs that mattered most were silent in opposite ways. The ledger bug produced a wrong answer with no error at all. The date bug did raise an error, but it was swallowed before the model could read it. Both were visible only because the span kept the tool's input, its output and the error together in one place. I had been treating a tool call as a function that returns a string. A tool result is a message to a reader who cannot ask a follow-up question. It should be written like one.


*I used AI tools while building this and writing it up. The runs, traces and numbers are from my own Sentry project.*
