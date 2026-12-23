# Research notes

Everything here was read on 2026-12-23 (UTC) from the pages linked below, or verified by running code against `@sentry/node` 11.29.0. Where something could not be verified, it says so.

## 1. The challenge

Source: https://dev.to/challenges/sentry-2026-12-02 and the two rules pages linked from it.

| | |
|---|---|
| Name | Sentry Agent Tracing Challenge (DEV, sponsored by Sentry, run by Major League Hacking PBC Inc) |
| Entry period | 9 Dec 2026 9:00 AM PST to 27 Dec 2026 11:59 PM PST. That end is 28 Dec 2026, 1:29 PM IST. |
| Winners announced | 7 January 2027 |
| Prizes | Three winners, each $1,000 USD, a DEV++ membership and a winner badge. Every valid entry gets a completion badge. |
| Entries | One per person, solo or in a team of up to four. If more than one is submitted, only the first counts. 18+. |
| Prompt | "Pick an AI agent, trace it with Sentry Agent Tracing, and write about what the traces showed." |

### What every submission must do

From the challenge page and repeated in the contest rules as "Required Elements":

1. Be a published DEV post that uses the submission template and the tag `sentrychallenge`.
2. Send agent traces to Sentry: **model calls, tool calls and token usage**. "Just naming Sentry or showing its logo doesn't count."
3. Use those traces to show how the agent is set up, how it performs (latency, tokens, cost), what went wrong, and how it was debugged and fixed.
4. Include traces and screenshots from Sentry in the post.
5. Include a demo: a video or a working link.
6. If the project needs a login, give judges test credentials or instructions.

Bonus: "use Conversations, find broken tool calls, or spot wasted tokens", written up in the Bonus section.

Hint from the page: "Projects on open-weight models and open-source harnesses fit well."

### Judging criteria

1. Meaningful use of Sentry Agent Tracing
2. How clearly the traces are explained
3. Originality and creativity

The contest rules add: "Judges will verify use of Sentry Agent Tracing by reviewing the traces and Sentry screenshots in each Entry's submission post, together with its demo." Ties are broken by the number of positive reactions on the post.

### The submission template

The "Submission Template" button prefills a post with front matter `tags: devchallenge, sentrychallenge` and these sections, in this order:

- `*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)*`
- `## What I Built` (what the agent does, who it is for, which model and harness)
- `## Demo` (video or working link)
- `## Code` (optional; a public repository is not required)
- `## How I Traced My Agent with Sentry` (the SDK, and where model calls, tool calls and token usage show up)
- `## What the Traces Showed` (1. latency, tokens, cost; 2. what went wrong; 3. how you fixed it)
- `## Traces and Screenshots` (required)
- `## Bonus` (optional: Conversations, broken tool calls, wasted tokens)

### Rules worth knowing

From https://dev.to/page/sentry-2026-12-02-contest-rules and https://dev.to/page/official-hackathon-rules:

- Eligibility excludes residents of a list of jurisdictions (Afghanistan, Belarus, Brazil, Central African Republic, Cuba, Equatorial Guinea, Iran, Iraq, Kosovo, Libya, Myanmar, North Korea, Russia, South Sudan, Sudan, Syria, Tanzania, Venezuela, Yemen). India is not on it.
- The entry must be the entrant's original work. Non-trivial use of prior work, including open source, must be credited in the post. Plagiarism disqualifies.
- Use of AI tools is allowed "as long as all other rules are followed".
- Non-English posts get a badge but are not eligible for prizes.
- Winners are emailed at the address on their DEV profile within 10 business days and may have to return an eligibility affidavit and tax information within 7 business days. Taxes on the prize are the winner's responsibility.
- The sponsor gets a licence to display the entry; ownership stays with the entrant.

### Where Sentry says to look

The challenge page: "Go to Dashboards > AI Agents (Overview, Models, Tools). Once the SDK is set up, agent runs also appear in your traces. The AI Spans view filters the waterfall down to the agent, LLM and tool calls, and the Conversations view replays full chat sessions."

The current product docs describe the same data under **Explore > Agents**, with three tabs: Conversations, Traces and LLM Calls, and the prebuilt **Agents dashboards** (Overview, Models, Tools) under Dashboards. The two descriptions do not quite match in navigation labels, so `OWNER-TODO.md` names both paths. Not verified in a live account.

Plan note from the page: the free Developer plan includes Agent Tracing with one user. No promo code.

## 2. Sentry Agent Tracing for Node.js

Sources: https://docs.sentry.io/platforms/javascript/guides/node/agent-tracing/ , its Manual Instrumentation page, and the product pages for Conversations, Agents Dashboards, Model Costs, Naming and Sampling.

### SDK facts

- Latest `@sentry/node` on the docs page and on npm: **11.29.0**. This repo pins it.
- From 11.0.0 the SDK auto-instruments the popular model SDKs (OpenAI, Vercel AI SDK, LangChain, LangGraph, Mastra, Groq, Together AI, Mistral and others) once tracing is on.
- This project calls the model over plain `fetch` in a hand-written loop, so none of that applies. Every agent span is created by hand, following the Manual Instrumentation page. That is deliberate: the post can then explain each attribute instead of pointing at a default integration.
- "From SDK 10.61.0, gen_ai spans are sent as standalone envelope items (avoids large-payload drops; required for Conversations)."

### Span hierarchy

```
invoke_agent <agent name>      op gen_ai.invoke_agent
  chat <requested model>       op gen_ai.chat           one per model request
  execute_tool <tool name>     op gen_ai.execute_tool   one per tool execution
  chat <requested model>
  ...
```

"Model and tool spans are siblings: end the model span before running a requested tool so model latency does not include tool execution time."

### Attributes

Set at span start (so head-based sampling can see them): `gen_ai.operation.name` (required), `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.agent.name` or `gen_ai.tool.name`.

| Span | Must | Should or optional |
|---|---|---|
| `gen_ai.chat` | `gen_ai.operation.name` = `chat`; span name `chat {model}`; `gen_ai.request.model`; `gen_ai.response.model` (listed as required) | `gen_ai.provider.name`, `gen_ai.agent.name`, `gen_ai.system_instructions`, `gen_ai.tool.definitions`, `gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.response.id`, `gen_ai.response.finish_reasons`, `gen_ai.request.temperature`, token usage |
| `gen_ai.invoke_agent` | `gen_ai.operation.name` = `invoke_agent`; span name `invoke_agent {agent}` | `gen_ai.agent.name`, `gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.pipeline.name` |
| `gen_ai.execute_tool` | `gen_ai.operation.name` = `execute_tool`; span name `execute_tool {tool}` | `gen_ai.tool.name`, `gen_ai.tool.description`, `gen_ai.tool.call.arguments`, `gen_ai.tool.call.result`, `gen_ai.agent.name` |

Token usage: `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.usage.total_tokens`, plus `gen_ai.usage.cache_read.input_tokens`, `gen_ai.usage.cache_creation.input_tokens` and `gen_ai.usage.reasoning.output_tokens` when the provider reports them.

Rules that are easy to get wrong:

- Complex values must be **JSON strings**. Span attributes only take primitives.
- Messages use `{role, parts}` with typed parts: `text`, `reasoning`, `tool_call` and `tool_call_response`. A tool call and its response are linked by a shared `id`.
- System prompts belong in `gen_ai.system_instructions`, not inside `gen_ai.input.messages`.
- `input_tokens` is the total and already includes cached tokens; `output_tokens` already includes reasoning tokens. Reporting cached or reasoning tokens larger than the totals produces negative costs.
- A failed operation gets span status ERROR and `error.type` set to "a low-cardinality error code or exception class". "Marking failed tools with an error status populates the Tool Errors widget."
- Deprecated names to avoid: `gen_ai.request.messages`, `gen_ai.response.text`, `gen_ai.tool.input`, `gen_ai.tool.output`, `gen_ai.tool.type`, `gen_ai.usage.input_tokens.cached`.

### Cost

Sentry estimates cost from the model name and token counts, using price data from models.dev and OpenRouter. "If no tokens are reported, or the model name doesn't match a known model, cost will be zero." That is a real risk for open-weight models behind arbitrary endpoints, where the model id may not match either price list.

To send your own figure, set `gen_ai.cost.total_tokens` (a number, USD) on the span, optionally with `gen_ai.cost.input_tokens` and `gen_ai.cost.output_tokens`. "Sentry preserves your cost attributes and doesn't replace them with its estimates." This project does that when `LLM_PRICE_INPUT_PER_MTOK` and `LLM_PRICE_OUTPUT_PER_MTOK` are set, and otherwise leaves the estimate to Sentry.

### Conversations

- A conversation is every span that shares a `gen_ai.conversation.id`.
- `Sentry.setConversationId(id)` stores the id on the isolation scope; the SDK then stamps it on AI spans as they start. "Set it yourself at the start of every request or operation that makes AI calls, before those calls run."
- Use the application's own chat or session id: "If there is no conversation ID, omit it instead of deriving one from a trace or request ID." Ids should be short and opaque, letters, digits, dashes or underscores.
- One conversation can span several traces, and one trace can hold several conversations.
- The list title comes from the first `role: "user"` message in `gen_ai.input.messages`, so that attribute has to be captured and well-formed.
- The User column needs `Sentry.setUser(...)` before the AI calls.
- The list shows duration, messages, errors, cost and the tools used. The detail view has a Transcript tab (failed tool calls get error styling) and a Timeline tab.

### Sampling

"Sentry uses head-based sampling, which means the sampling decision happens once at the root span. All child spans, including gen_ai.* operations, inherit that decision." The docs recommend a `tracesSampler` that returns 1.0 when `gen_ai.operation.name` is present and when the route serves AI features. This project does both and drops the demo page's own static requests.

### Naming

Dashboards group by `gen_ai.agent.name`. This project uses two names, `shaadi-desk-v1` and `shaadi-desk-v2`, so the before and after versions can be compared with a filter rather than by eyeballing timestamps.

### Verified locally against `@sentry/node` 11.29.0

A test initialises the real SDK with an in-memory transport and inspects the envelopes (`test/tracing.test.ts`). Findings:

- Manual `gen_ai.*` spans are emitted as span v2 envelope items with `sentry.op`, `status` (`ok` or `error`), `parent_span_id` and typed attributes.
- `ConversationId` is a default integration. It copies the scope's conversation id onto a span at span start, and only when the span's op starts with `gen_ai.`. The op therefore has to be passed to `startSpan`, and the id has to be set first. This project also sets `gen_ai.conversation.id` explicitly on each span so the result does not depend on that ordering.
- The SDK does **not** truncate manually set attributes: a 50,000 character `gen_ai.input.messages` went out whole. This project caps content attributes at 20,000 characters itself and keeps the JSON valid.
- Outgoing `fetch` calls are instrumented automatically, so each `gen_ai.chat` span gets an `http.client` child for the real HTTP request.
- By default the SDK would attach `sentry-trace` and `baggage` headers to that request, sending them to the model provider. `tracePropagationTargets: []` stops it; a test asserts the headers are absent.
- Under the Node HTTP server, a request becomes an `http.server` root span and the agent span nests under it.

### Not verified

- Anything in the Sentry UI. There was no Sentry account to test with, so screen names in `OWNER-TODO.md` come from the docs and the challenge page.
- Whether Sentry truncates or drops very large attributes on ingest. The 20,000 character cap is a precaution.
- Whether Sentry's price lists recognise a given open-weight model id.
- How Sentry's dashboards treat custom numeric attributes such as `agent.context.tokens.tool_results_stale`. The docs imply any span attribute can be queried in Explore; this was not tried.

## 3. What other people built

Source: the DEV API, `GET /api/articles?tag=sentrychallenge`, read on 2026-12-23. It returned **187 posts** tagged `sentrychallenge`, published between 10 and 23 December, excluding the DEV team's launch post.

### Shape of the field

Rough keyword counts over titles and descriptions (a post can be in several groups):

| Theme | Posts |
|---|---|
| Wasted tokens or cost | about 51 |
| "Zero errors but wrong": silent failures, HTTP 200, green traces | about 30 |
| Retry storms and loops | about 24 |
| Local or small open-weight models | about 22 |
| Money, invoices, ledgers, orders | about 20 |
| Incident, on-call, SRE and triage agents | about 14 |
| MCP servers | about 7 |
| Games (dungeon, chess, text adventures, dice) | about 7 |
| Conversations named in the title or description | 2 |

Other signals: 70 posts are tagged `python` and 5 are tagged `javascript`. The median post has 0 reactions; 23 have five or more; 10 have ten or more.

### What the most-reacted entries do

- **"The tool said "evidence incomplete". My agent answered anyway."** (68 reactions, the leader by a wide margin). An agent that pages through a trades API. Hand-written Node loop. 32 fixed questions, ground truth computed in code, custom `evidence.*` and `eval.*` attributes on spans, a public replay page where every run can be stepped through, and a second data recording taken after the fixes so nothing was tuned on it.
- **"I gave an AI agent delete rights in my AWS account. It went for prod 6 times."** (37). Stakes in the title, one counted failure.
- **"My phone felt the microwave running. My agent read the numbers and said it didn't know."** (36). An unusual data source and a model that declined to guess.
- **"I Trapped an AI Agent in a Dungeon. Every Decision Costs Tokens."** (24). A game with a token budget.
- **"My Guard Flagged 52 of 72 Honest Requests. It Didn't Know Who Was Asking"** (14) and **"I asked my AI agent for headings. It replied "Thank you for sharing.""** (14). One specific, countable, slightly absurd failure each.

Patterns in what works:

1. The title is one concrete, surprising observation, not a category ("token bloat", "retry storm").
2. There is a fixed task set with answers checked in code, so "wrong" is a number rather than an impression.
3. Custom span attributes carry the evidence. The best posts do not stop at the default token and latency columns.
4. Something the reader can click: a replay page, not only a video.
5. Honesty about limits: small samples, what was not tested, what a fix did not solve.

Patterns in what blends in: titles of the form "Cutting X% of tokens with Sentry Agent Tracing", incident-triage agents, and posts where the before version reads as built to fail.

### Close neighbours to avoid

- Hackathon and bounty scouting agents: at least five entries. Dropped as an idea for that reason.
- "My Agent Charged Rp50 for a Rp50.000 Order": a number-format bug with Indonesian separators. The lakh bug in this project is the same family of bug (locale number formats) with a different mechanism (unit words, not separators). The post must not lean on the number-format angle alone.
- A budget agent that read the same table twice, and several ledger and invoice agents. None is about a wedding, Indian number units, or a conversation that re-sends old tool results.

### What this entry does differently

1. **Domain.** No wedding, guest-list, rupee, lakh or India-specific entry exists among the 187. It gives the post a voice and a title nobody else can have.
2. **A context ledger.** Sentry reports how many input tokens a model call used. It does not say what they were made of. Each `gen_ai.chat` span here carries the split by source: system prompt, tool definitions, user, assistant, tool results from this turn, and tool results left over from earlier turns. No entry sampled does this. It turns "wasted tokens" from a total into an attribution.
3. **Conversations as the method, not a checkbox.** Only 2 of 187 posts put Conversations up front. One task here is a three-turn conversation built to show the turn-over-turn growth.
4. **The error the model saw versus the error that happened.** Tool spans record both the real failure (`error.type`, `agent.tool.error_message`) and the exact text handed back to the model (`gen_ai.tool.call.result`). In v1 those differ, and that gap is the cause of the retry loop.
5. **TypeScript, no framework, no model SDK.** 5 of 187 entries are tagged JavaScript. Every span is written by hand and tested against the real SDK's envelopes.
6. **Reproducible.** One command runs both versions over the same tasks and prints the table. A static replay page shows every step of both.

## 4. Decisions that follow from the research

- TypeScript on Node 22, `@sentry/node` 11.29.0, manual `gen_ai.*` spans, no agent framework.
- Any OpenAI-compatible endpoint, configured by environment, so an open-weight model can be used through OpenRouter, Groq, Together, Cerebras or a local Ollama.
- Two agent names, one per version, so Sentry's own filters do the comparison.
- Fixed tasks with ground truth computed in code, and the verdict written to the agent span as `eval.correct`.
- Explicit cost attributes when prices are configured, because an open-weight model id may not be in Sentry's price lists.
- Every number in the post comes from a real run. `POST.md` has placeholders, not figures.
