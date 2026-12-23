# Idea selection

Three candidate agents, scored against the three judging criteria, then one pick. The field survey behind the originality scores is in `RESEARCH.md`, section 3.

## What a strong entry needs

From the rules and from the entries that are doing well:

- A real debugging story: failure modes that the traces expose, then a fix that is measured.
- Several distinct failure modes, so the write-up can use more than one Sentry view: a broken tool call, a retry loop, wasted tokens, a slow tool.
- Failures that come from ordinary first-draft code, not from a prompt that tells the model to fail.
- A fixed task set with answers checked in code, so "wrong" is a count.
- A domain nobody else picked, and a title that is one concrete observation.
- An open-weight model behind an OpenAI-compatible endpoint, and a small hand-written harness.
- It has to run offline for tests and demos, which rules out anything that needs a live third-party API to do its job.

## Candidate A: Hackathon Scout

An agent that reads hackathon and challenge pages and ranks them: deadline in IST, prize, effort, odds.

- Tools: fetch a page, extract rules, convert a deadline between time zones, estimate expected value.
- Failure modes: raw HTML dumped into the context (a challenge page is around 90 KB), the same page fetched several times, a time zone tool that mishandles the half-hour IST offset.
- Why it appeals: it is the tool this repo's owner would actually use, and the post could be about the challenge it was entered in.

| Criterion | Score | Reason |
|---|---|---|
| Meaningful use of Agent Tracing | 4/5 | Good token and tool-latency story, and a real slow tool (network fetch). |
| Clarity of trace explanation | 3/5 | Live pages change, so runs are not repeatable and before and after are hard to compare fairly. |
| Originality | 2/5 | At least five entries already scout hackathons or bounties, one with nearly this title. |
| **Total** | **9/15** | |

Also needs page fixtures to run offline, which means either copying other people's pages into the repo or writing fake ones.

## Candidate B: UPI Ledger Analyst

A text-to-SQL agent over a personal transactions table: "how much did I spend on food delivery in November?"

- Tools: describe schema, run SQL, categorise a merchant, calculate.
- Failure modes: unbounded result sets in the context, schema and sample rows re-sent on every call, wrong column names causing SQL error loops, merchant categorisation done one row at a time.

| Criterion | Score | Reason |
|---|---|---|
| Meaningful use of Agent Tracing | 4/5 | Every failure mode maps cleanly to a span. |
| Clarity of trace explanation | 4/5 | SQL in, rows out is easy to show in a tool span. |
| Originality | 2/5 | Text-to-SQL is the default agent demo. The field already has a SQL agent, a DBA agent, budget and ledger agents, and about 20 money-themed posts. |
| **Total** | **10/15** | |

It would be a competent entry that reads like twenty others.

## Candidate C: Shaadi Desk (wedding planning agent)

An agent that answers planning questions for one Indian wedding: who has confirmed for which event and what they eat, whether a venue is free and big enough, what the caterer will cost, how much is committed, paid and due, and whether both families invited the same people.

- Data: a synthetic, seeded wedding. 240 guests across four events with RSVP, side, city and meal preference; venues with booking sheets; caterer quotes per plate; a payments ledger. Amounts are written the way vendors write them: "12 lakh", "4.5 L", "₹3,00,000".
- Tools: search guests, count guests, vendor quotes, venue availability, ledger summary, duplicate finder, calculator.
- Harness: a hand-written loop over any OpenAI-compatible endpoint.

Failure modes in the first version, each one an ordinary first-draft decision:

| Failure | First-draft cause | How a trace shows it |
|---|---|---|
| Wrong money totals, no error | The ledger tool parses amounts with `parseFloat`, so "12 lakh" becomes 12 | The run is graded wrong (`eval.correct` false), every span is green, and the tool span's result shows a total that cannot be right |
| Retry loop on one tool | The availability tool wants `DD-MM-YYYY`, its schema never says so, and the harness replaces every tool error with "Tool call failed" | A row of red `execute_tool` spans with different date spellings; the span holds the real reason, the result attribute shows what the model was told |
| Wasted tokens | Headcounts are answered by returning every matching guest row, pretty-printed, and keeping it in the history | Input tokens per model call, and the context ledger showing most of them are tool results |
| Tokens that grow turn over turn | Old tool results are re-sent on every later turn of a conversation | The Conversations view, and the "tool results from earlier turns" share on each chat span |
| A slow tool | Every guest search re-runs a pairwise duplicate scan over the whole list | Tool span duration next to the model spans |

| Criterion | Score | Reason |
|---|---|---|
| Meaningful use of Agent Tracing | 5/5 | Uses the trace waterfall, the Tools dashboard, the Models dashboard and Conversations for different findings, plus custom attributes for the two things the defaults cannot show: what the input tokens are made of, and what the model was told when a tool failed. |
| Clarity of trace explanation | 5/5 | Deterministic data and a fixed task list mean each finding is one span a reader can be pointed to. Both versions run on the same tasks. |
| Originality | 5/5 | Nothing among 187 entries is about a wedding, rupees, lakh, or India. The lakh bug gives a title no other entry can have. |
| **Total** | **15/15** | |

Risks, and what was done about them:

- **Looks contrived.** The before version must not read as built to fail. Every v1 bug is something a reasonable first draft does (parse a number with `parseFloat`, wrap tool errors in a generic message, return the rows, keep the history). The post says plainly that v1 is kept in the repo behind a flag so the traces can be reproduced. It does not pretend the bugs are still unknown.
- **One neighbour.** An existing entry is about a rupiah separator bug. This one must lead with the whole chain (wrong answer, green trace, tool span) and not only with "a number was parsed wrongly".
- **A real model may behave differently from the plan.** It may guess the date format on the first try, or miscount rows that the plan assumed it would count correctly. That is fine and probably better: the post has placeholders for what the traces actually show, including a section for the thing that was not expected.
- **Token-heavy v1 on small free tiers.** The guest count is configurable, and the client retries rate limits with backoff.

## Decision

**Candidate C, Shaadi Desk.** It scores highest on all three criteria, it is the only one with no close neighbour in the field, and its data is fully synthetic and deterministic, so it runs offline and both versions can be compared on identical tasks.

Design choices that follow:

- Two agent versions in one codebase, `shaadi-desk-v1` (before) and `shaadi-desk-v2` (after), with identical tracing. Sentry's agent filter does the comparison.
- Eight tasks, ten turns. One task is a three-turn conversation.
- Ground truth computed from the dataset in code, never through the agent's tools, and written to the agent span as `eval.correct`.
- A scripted mock model for tests and the offline demo. It is one policy for both versions, so any difference it shows comes from the tools and the harness. Its numbers are never used in the post.
