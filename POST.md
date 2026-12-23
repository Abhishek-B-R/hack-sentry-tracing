<!--
DRAFT. Read this block, then delete it before publishing.

How placeholders work:
  [[N-xx: ...]]     a number or value you copy from your own run or from Sentry
  [[SHOT-xx: ...]]  a Sentry screenshot you take and upload to DEV
  [[TODO: ...]]     a sentence you write yourself
  [[CHECK: ...]]    a claim that depends on how your model behaved; keep, edit or delete it

OWNER-TODO.md says where every placeholder comes from, in order.

Rules for filling this in:
  1. Never type a number that you did not read off your own run or your own Sentry project.
  2. If a trace does not show what the sentence around a placeholder says, rewrite the sentence. The post must describe your traces, not this draft.
  3. Before publishing, search for "[[" and make sure nothing is left.
-->

---
title: "[[TODO: pick one title from the list at the bottom of this file, or write a better one from your traces]]"
published: false
tags: devchallenge, sentrychallenge, ai, typescript
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)*

I asked my wedding planning agent how much we had committed to vendors so far.

It called its ledger tool, got a number back, and answered in a confident sentence: [[N-01: the v1 answer to the ledger question, quoted exactly]].

The real figure, added up by hand from the same ledger, is ₹35,38,000. The agent was off by [[N-02: the difference between ₹35,38,000 and the committed total v1 reported]].

Nothing failed. No exception, no red span, no retry. The run finished in [[N-03: duration of that run]] and every span in the trace was green. I only found it because the trace put the tool's arguments and its result side by side, and the result could not possibly be right.

[[SHOT-01: the v1 ledger-totals trace in the AI Spans view, all spans green, with the ledger_summary span selected so its result is visible]]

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

**The model** is [[N-04: model id, for example meta-llama/llama-3.3-70b-instruct]], an open-weight model, served by [[N-05: provider, for example OpenRouter]] through its OpenAI-compatible endpoint. The endpoint, model and key are environment variables, so the same code runs against a local Ollama.

**The harness** is mine: about 500 lines of TypeScript in one file, no agent framework and no model SDK. It builds the request, calls the endpoint with `fetch`, runs whatever tools the model asks for, and loops until the model answers or a step limit is reached.

**The tools:** `search_guests`, `count_guests`, `get_vendor_quotes`, `check_venue_availability`, `ledger_summary`, `find_duplicate_guests` and `calculate`.

**Two versions.** The repository contains the agent twice, selected by one flag:

- `shaadi-desk-v1` is the first version I wrote, bugs included.
- `shaadi-desk-v2` is the version after the fixes described below.

I kept v1 runnable on purpose. Both versions send exactly the same spans, so anyone can run both and see the same traces I am describing, and I can compare them in Sentry by filtering on the agent name instead of trusting my memory of how bad it used to be.

**How I measured.** Eight fixed tasks, ten turns in total (one task is a three-turn conversation). The correct answer to each is computed in code straight from the dataset, never by a model and never through the agent's own tools. A turn counts as correct only if the expected numbers appear in the answer. Each version ran the full set [[N-06: number of repeats, for example 3]] times.

## Demo

[[TODO: embed the demo video here, for example {% embed https://youtu.be/VIDEO_ID %}]]

[[TODO: if you published the replay page, link it here: "Replay every run step by step: https://YOUR-USER.github.io/YOUR-REPO/". It shows each model call and tool call of v1 next to v2 for every task. Delete this line if you did not publish it.]]

The video shows the web demo, which asks v1 and v2 the same question and draws both turns side by side as span waterfalls, and then the same two runs in Sentry. The demo page is a preview of the steps; the Sentry screenshots below are the evidence.

[[TODO: if you hosted the static build, link it here and say this: "Try it in your browser, no account needed. It runs on a scripted stand-in model, so its numbers are not results." Delete this line if you did not host it.]]

To run it yourself, with no keys and no account, on a scripted stand-in model:

```bash
git clone [[TODO: repository URL]]
cd [[TODO: repository folder]]
npm start
```

## Code

[[TODO: repository URL, if you made it public. Otherwise delete this section.]]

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

```
invoke_agent shaadi-desk-v1            one user turn
  chat <model>                         one model request
    POST <provider>                    the HTTP call (added by the SDK)
  execute_tool search_guests           one tool run
  chat <model>
  execute_tool check_venue_availability
  ...
```

Model calls and tool calls are siblings, not nested. The model span ends before the tool starts, so model latency and tool latency are separate numbers.

[[SHOT-02: one full v1 trace in the AI Spans view, showing the invoke_agent span with its chat and execute_tool children]]

**Model calls.** Each `gen_ai.chat` span carries the requested model, the model that actually answered, the provider, and the token usage the endpoint reported:

```ts
"gen_ai.usage.input_tokens": usage.inputTokens,
"gen_ai.usage.output_tokens": usage.outputTokens,
"gen_ai.usage.total_tokens": usage.inputTokens + usage.outputTokens,
```

It also carries the system prompt, the tool definitions, the messages sent and the reply, as JSON strings in the `{role, parts}` shape Sentry reads. A tool request and its result share an id, so Sentry can pair them up.

[[SHOT-03: one gen_ai.chat span opened, showing model, input tokens, output tokens and cost]]

**Cost.** [[CHECK: keep one of the next two sentences and delete the other.]] Sentry priced the model itself from its token counts. / Sentry did not know the price of my model id, so I set the per-million-token prices in two environment variables and sent the cost on each span as `gen_ai.cost.total_tokens`, which Sentry keeps instead of estimating.

**Tool calls.** Each `gen_ai.execute_tool` span has the tool name, the arguments the model sent and the result it got back. A tool that fails gets an error status, which is what makes it show up in the Tools dashboard:

```ts
if (outcome.error) span.setStatus({ code: SPAN_STATUS_ERROR, message: "internal_error" });
```

**Conversations.** Each chat session calls `Sentry.setConversationId(session.id)` before its first span starts. The turns of one chat are separate traces, but they share the conversation id, so Sentry's Conversations view shows them as one transcript.

**Three things I added that the standard attributes do not cover.** These turned out to matter more than anything else.

1. *What the input tokens are made of.* Sentry tells me a model call used 9,000 input tokens. It cannot know why. So every chat span also records the split by source:

   ```
   agent.context.tokens.system
   agent.context.tokens.tool_definitions
   agent.context.tokens.user
   agent.context.tokens.assistant
   agent.context.tokens.tool_results_current    tool output from this turn
   agent.context.tokens.tool_results_stale      tool output from earlier turns, sent again
   ```

   The split is done by character share and scaled to the real token count from the endpoint, so the six numbers add up to `gen_ai.usage.input_tokens`.

2. *What the model was told when a tool failed.* `gen_ai.tool.call.result` holds exactly the text handed back to the model. A second attribute, `agent.tool.error_message`, holds what actually went wrong. I assumed those would always be the same thing.

3. *Whether the answer was right.* For benchmark runs the agent span gets `eval.correct`, `eval.expected` and `eval.detail`. That makes "show me the runs that were wrong and had no errors" a search in Sentry.

## What the Traces Showed

### 1. How the agent performs

The same ten turns, [[N-06]] runs each, on [[N-04]]:

| Total over all turns | v1 | v2 | Change |
|---|---|---|---|
| Correct turns | [[N-10]] | [[N-11]] | |
| Model calls | [[N-12]] | [[N-13]] | [[N-14]] |
| Tool calls | [[N-15]] | [[N-16]] | [[N-17]] |
| Tool errors | [[N-18]] | [[N-19]] | [[N-20]] |
| Latency | [[N-21]] | [[N-22]] | [[N-23]] |
| Time inside tools | [[N-24]] | [[N-25]] | [[N-26]] |
| Input tokens | [[N-27]] | [[N-28]] | [[N-29]] |
| Output tokens | [[N-30]] | [[N-31]] | [[N-32]] |
| Cost | [[N-33]] | [[N-34]] | [[N-35]] |

[[TODO: paste the per-turn table from bench-results/<your-run>.md here, or link to it.]]

[[SHOT-04: the Agents Overview dashboard with both agents visible: agent runs, LLM calls, tokens used and tool calls]]

[[SHOT-05: the Models dashboard (model cost, tokens used, token types), filtered to shaadi-desk-v1, and the same filtered to shaadi-desk-v2]]

Where the time goes: [[TODO: one or two sentences from your traces. For example, what share of a typical v1 run was model time versus tool time, and which single span was the longest.]]

### 2. What went wrong

#### The ledger tool was wrong and green

This is the run from the top of the post. I searched for agent spans with `eval.correct` false and no error status, and got [[N-40: how many v1 runs matched]] runs. [[CHECK: all of them were the two ledger tasks. Edit if your search returned other tasks too.]]

Opening one, the `ledger_summary` span says:

- arguments: [[N-41: gen_ai.tool.call.arguments from the span]]
- result: [[N-42: gen_ai.tool.call.result from the span]]
- status: ok

[[SHOT-06: the ledger_summary span detail in a v1 run, showing arguments and result]]

The paid total was larger than the committed total, so the tool was telling me we had overpaid our vendors. [[CHECK: this is true of the default data. Confirm the result in your span shows paid above agreed and due negative, or delete this paragraph.]] The model did not question it. It formatted the number nicely and moved on.

The cause was one line. The ledger stores amounts as vendors wrote them, and v1 read them like this:

```ts
export function parseAmountNaive(text: string): number {
  const value = parseFloat(text.replace(/[₹,]/g, "").trim());
  return Number.isNaN(value) ? 0 : value;
}
```

`parseFloat("12 lakh")` is `12`. It does not throw and it does not return `NaN`. It reads the digits, stops at the space and is satisfied. So `₹3,00,000` came through correctly, and the ₹12 lakh venue was added to the total as twelve rupees. Six of the nine agreed amounts were written in lakh, including the four largest, so the biggest bookings were exactly the ones that vanished.

No amount of looking at latency or token charts would have found this. What found it was having the tool's input and output on the span, next to a grade that said the answer was wrong.

#### One tool failed [[N-43: number of failed check_venue_availability spans in one v1 venue-check run]] times in a row, and the model never knew why

The venue question produced this in v1:

[[SHOT-07: the v1 venue-check trace in the AI Spans view, showing the repeated red check_venue_availability spans]]

[[CHECK: the next paragraph describes a model that kept trying different date formats. If your model did something else (gave up, got it right first time, repeated the same call), describe that instead. The tool-span attributes below will be the same either way if at least one call failed.]]

The model called `check_venue_availability`, failed, and tried again with the date written differently. And again. The arguments on the failed spans, in order:

[[N-44: the date argument from each failed span, one per line]]

Each attempt was a full model round trip that re-sent the whole context. Those retries alone cost [[N-45: sum of input tokens of the chat spans between the first failure and the success, or to the end of the run]] input tokens.

Why did it not just fix the date? The failed tool span answers that. It has both attributes I mentioned earlier:

- `agent.tool.error_message`: [[N-46: value from the span]]
- `gen_ai.tool.call.result`: [[N-47: value from the span]]

[[SHOT-08: one failed check_venue_availability span detail, showing error.type, agent.tool.error_message and gen_ai.tool.call.result together]]

The tool knew exactly what was wrong. My harness caught the error and handed the model a generic sentence instead:

```ts
const content = this.#policy.descriptiveErrors
  ? JSON.stringify({ error: failure.code, message: failure.message })
  : JSON.stringify({ error: GENERIC_TOOL_ERROR });   // "Tool call failed"
```

On top of that, the tool wanted `DD-MM-YYYY` because that is how the venue's booking sheet stores dates, and the tool's schema described the argument only as "Date to check". The model was being asked to guess a format and then told nothing about its guesses. The loop was my fault twice.

The Tools dashboard showed the same thing from further away: [[N-48: check_venue_availability error count and total calls for v1 from the Tools dashboard]].

[[SHOT-09: the Tools dashboard for v1: Tool Calls and Tool Errors widgets and the per-tool table]]

#### A headcount cost [[N-49: input tokens of the v1 sangeet-headcount run]] input tokens

To answer "how many guests have confirmed for the sangeet", v1 called `search_guests`, which returned every matching guest with every field, as pretty-printed JSON. The tool span shows the size: [[N-50: agent.tool.result_chars on that search_guests span]] characters.

The context ledger on the next model call shows what that did:

| Source | Tokens |
|---|---|
| System prompt | [[N-51]] |
| Tool definitions | [[N-52]] |
| User and assistant messages | [[N-53]] |
| Tool results | [[N-54]] |

[[SHOT-10: a v1 gen_ai.chat span with the agent.context.tokens.* attributes visible]]

[[N-55: tool results as a percentage of that call's input tokens]] of that call was guest rows, sent so the model could count them. [[CHECK: if v1 got any headcount wrong in your run, say so here with the expected and actual numbers: a model counting a few hundred JSON rows by eye is not reliable, and that is a second cost of this design.]]

#### Every later turn paid for the first one again

One task is a three-turn conversation: how many outstation guests have confirmed, how many hotel rooms is that, does it fit the budget. Only the first turn needs the guest list. Turns two and three are arithmetic.

In Sentry's Conversations view, v1's three turns look like this:

[[SHOT-11: the v1 hotel-rooms conversation in the Conversations view, transcript or timeline, with token or cost figures visible]]

Input tokens by turn: [[N-56: turn 1]], [[N-57: turn 2]], [[N-58: turn 3]].

Turn three is one multiplication and one subtraction. The context ledger says [[N-59: agent.context.tokens.tool_results_stale on the first chat span of v1 turn 3]] of its input tokens were `tool_results_stale`: the guest list from turn one, re-sent because my loop kept the whole history and never looked at what was in it.

This is the finding I would not have made from a single trace. Each turn, looked at alone, is a normal-sized trace. It is only when the turns sit next to each other as one conversation that the pattern shows.

#### A guest search that took [[N-60: typical duration of a v1 search_guests span]]

In the Tools dashboard, `search_guests` had an average duration of [[N-61: avg duration v1]]. For an in-memory filter over 240 rows that is absurd.

The cause: v1 annotates every row with a "possible duplicate" marker, and to do that it re-ran a pairwise comparison of the whole guest list on every search. 240 guests is 57,360 comparisons, each one normalising two phone numbers and computing an edit distance between two names.

I want to be honest about the scale here. Next to model calls of [[N-62: typical chat span duration]], this was not what made the agent slow. It was [[N-63: tool time as a percentage of total v1 latency, from the totals table]] of total latency. I fixed it because the span made it obvious and the fix was small, not because it was the bottleneck.

#### What I did not expect

[[TODO: one finding from your real traces that this draft did not predict. Look at: a tool the model called that it did not need; an unknown tool name or malformed arguments (error.type unknown_tool, invalid_json, invalid_arguments); a v2 run that was still wrong; a task where v2 used more tokens than v1; HTTP retries (agent.model.retries above 0). Say what the span showed. If there is truly nothing, delete this heading.]]

### 3. How I fixed it

Each fix is small. What matters is that each one maps to a span that showed the problem.

| Problem the trace showed | Fix in v2 |
|---|---|
| Ledger totals wrong, status ok | A rupee parser that understands lakh, crore, L, Cr and k. If a ledger row cannot be read, the tool now fails loudly instead of counting it as zero. |
| Model retried a tool without knowing why it failed | Tool errors reach the model with a code and a message that says what to change. The date argument is documented as `YYYY-MM-DD` and common spellings are accepted. |
| A repeated failing call could run until the step limit | A loop guard: the same call failing twice is not executed a third time, and the run stops after two blocked calls. |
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

And then I ran the same ten turns again. The same search that found the wrong-but-green runs in v1 (`eval.correct` false, no error) returned [[N-64: how many v2 runs matched]] for v2.

The venue question in v2:

[[SHOT-12: the v2 venue-check trace in the AI Spans view]]

The three-turn conversation in v2, input tokens by turn: [[N-65: turn 1]], [[N-66: turn 2]], [[N-67: turn 3]]. `tool_results_stale` on turn three: [[N-68]].

[[SHOT-13: the v2 hotel-rooms conversation in the Conversations view]]

**What the fixes did not fix.** [[TODO: be specific and honest. Candidates: any v2 turn that was still wrong and why; the fact that v2's tool definitions are longer, so simple tasks can cost more input tokens than in v1 (compare the ledger-totals rows in your per-turn table); that ten turns on one model and one seed is a small sample; that the answer checker only looks for the expected numbers and would miss a right number in a wrong sentence.]]

## Traces and Screenshots

[[TODO: the screenshots are placed inline above, next to the claim each one supports. If you have extra ones worth showing, add them here with one line each saying what to look at. Suggested extras:]]

[[SHOT-14: a search in Sentry for agent spans with eval.correct false, showing the list of wrong runs for v1]]

[[SHOT-15: the Conversations list showing the benchmark conversations with duration, messages, errors, cost and tools columns]]

## Bonus

**Conversations.** Each chat session and each benchmark task is one conversation, set with `Sentry.setConversationId` before any span starts, with the user set through `Sentry.setUser`. That view is what exposed the turn-over-turn growth: turn three of a three-turn chat was paying [[N-59]] tokens for a guest list it did not need. A single trace cannot show that, because each turn is its own trace.

**Broken tool calls.** [[N-18]] tool errors across the v1 runs, [[N-19]] in v2. The useful part was not the count. It was recording, on the same span, both the real error and the text the model was shown, and seeing that they were different. The model was not being stubborn. It was being kept in the dark by my own error handling.

**Wasted tokens.** Input tokens went from [[N-27]] to [[N-28]] over the same turns ([[N-29]]). The context ledger attributes are what made this actionable: they turned "this call used a lot of tokens" into "[[N-55]] of this call is guest rows" and "[[N-59]] tokens of this call are leftovers from two turns ago". [[CHECK: only if true in your run:]] The worst single model call was [[N-69: the largest gen_ai.usage.input_tokens on any v1 chat span]] input tokens, in the [[N-70: task id]] task.

One more thing I took from this. The two bugs that mattered most were silent in opposite ways. The ledger bug produced a wrong answer with no error at all. The date bug produced plenty of errors, but they were swallowed before the model could read them. Both were visible only because the span kept the tool's input, its output and the error together in one place. I had been treating a tool call as a function that returns a string. A tool result is a message to a reader who cannot ask a follow-up question. It should be written like one.

<!--
Title options. Use one only if your traces back it up.

1. My wedding agent booked a ₹12 lakh venue for ₹12. Every span was green.
   (Needs: SHOT-06 or a venue-category ledger_summary span showing 12. Run:
   npm run ask -- --mode before "How much have we agreed to pay for the venue?" and check the tool span.)
2. "Tool call failed": my agent guessed a date [[N-43]] times because I never told it what went wrong.
   (Needs: the retry loop in SHOT-07 and the two attributes in SHOT-08.)
3. Turn three of my wedding agent's chat was one subtraction. It cost [[N-58]] tokens.
   (Needs: SHOT-11 and N-56 to N-59.)

Cover image: SHOT-07 or SHOT-01 cropped wide works well.
-->
